/**
 * NTM Viewer Application
 * Main application logic for displaying NOAA marine chart updates
 */

require([
    "esri/Map",
    "esri/views/MapView",
    "esri/layers/FeatureLayer",
    "esri/layers/TileLayer",
    "esri/layers/GraphicsLayer",
    "esri/Graphic",
    "esri/renderers/UniqueValueRenderer",
    "esri/symbols/SimpleFillSymbol",
    "esri/symbols/SimpleMarkerSymbol",
    "esri/widgets/Legend",
    "esri/geometry/Extent"
], function (
    Map, MapView, FeatureLayer, TileLayer, GraphicsLayer, Graphic,
    UniqueValueRenderer, SimpleFillSymbol, SimpleMarkerSymbol, Legend, Extent
) {

    // =========================================
    // State Management
    // =========================================

    const state = {
        map: null,
        view: null,
        layers: {
            noaaBasemap: null,
            productAOI: null,
            criticalUpdates: null
        },
        layerViews: {
            productAOI: null,
            criticalUpdates: null
        },
        filters: {
            dateFrom: null,
            dateTo: null,
            infoCodes: [],
            actionTaken: []
        },
        uniqueInfoCodes: new Set(),
        debounceTimer: null,
        isLoading: false
    };

    // =========================================
    // Initialization
    // =========================================

    async function init() {
        showLoading(true);

        try {
            // Create base map
            state.map = new Map({
                basemap: "hybrid" // Start with hybrid, toggle adds NOAA layer on top
            });

            // Create map view
            state.view = new MapView({
                container: "viewDiv",
                map: state.map,
                center: CONFIG.initialView.center,
                zoom: CONFIG.initialView.zoom,
                popup: {
                    dockEnabled: true,
                    dockOptions: {
                        buttonEnabled: false,
                        breakpoint: false,
                        position: "bottom-right"
                    }
                }
            });

            await state.view.when();

            // Create NOAA Charts basemap layer (initially hidden - satellite is default)
            // This is a tiled/cached service, so we use TileLayer
            state.layers.noaaBasemap = new TileLayer({
                url: CONFIG.basemaps.noaaENC.url,
                title: 'NOAA Charts',
                visible: false
            });
            state.map.add(state.layers.noaaBasemap, 0);

            // Create feature layers
            await createFeatureLayers();

            // Get LayerViews for client-side querying
            const [aoiView, criticalView] = await Promise.all([
                state.view.whenLayerView(state.layers.productAOI),
                state.view.whenLayerView(state.layers.criticalUpdates)
            ]);
            state.layerViews.productAOI = aoiView;
            state.layerViews.criticalUpdates = criticalView;

            // Set default date range (last 90 days)
            setDefaultDateRange();

            // Fetch unique InformationCode values and populate filter
            await fetchUniqueInfoCodes();

            // Setup event listeners
            setupEventListeners();

            // Initial filter application
            applyFilters();

            // Initial info codes update for extent
            await updateInfoCodesForExtent();

            // Watch for extent changes (debounced)
            state.view.watch("extent", debounce(() => {
                // Refresh layers to ensure they render only features matching definitionExpression
                state.layers.productAOI.refresh();
                state.layers.criticalUpdates.refresh();

                updateFeatureCounts();
                updateInfoCodesForExtent();
            }, CONFIG.query.debounceMs));

        } catch (error) {
            console.error("Initialization error:", error);
        } finally {
            showLoading(false);
        }
    }

    // =========================================
    // Layer Creation
    // =========================================

    async function createFeatureLayers() {
        // Product AOI Layer (Polygons)
        const aoiRenderer = new UniqueValueRenderer({
            field: CONFIG.layers.productAOI.symbologyField,
            defaultSymbol: new SimpleFillSymbol({
                color: [100, 100, 100, 0.3],
                outline: { color: [100, 100, 100, 1], width: 1 }
            }),
            uniqueValueInfos: [] // Will be populated dynamically
        });

        // Build initial date filter (last 90 days) to prevent loading ALL features
        const today = new Date();
        const ninetyDaysAgo = new Date(today);
        ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);
        const dateFromStr = ninetyDaysAgo.toISOString().split('T')[0];
        const dateToStr = new Date(today.getTime() + 86400000).toISOString().split('T')[0]; // +1 day

        const initialAOIFilter = `${CONFIG.layers.productAOI.dateField} >= DATE '${dateFromStr}' AND ${CONFIG.layers.productAOI.dateField} < DATE '${dateToStr}'`;
        const initialCriticalFilter = `${CONFIG.layers.criticalUpdates.dateField} >= DATE '${dateFromStr}' AND ${CONFIG.layers.criticalUpdates.dateField} < DATE '${dateToStr}'`;

        state.layers.productAOI = new FeatureLayer({
            url: CONFIG.layers.productAOI.url,
            title: CONFIG.layers.productAOI.title,
            outFields: CONFIG.layers.productAOI.outFields,
            renderer: aoiRenderer,
            definitionExpression: initialAOIFilter, // Apply date filter immediately
            popupTemplate: {
                title: "{Title}",
                content: [
                    {
                        type: "fields",
                        fieldInfos: [
                            { fieldName: "Chart", label: "Chart Number" },
                            { fieldName: "Title", label: "Title" },
                            { fieldName: "Scale", label: "Scale", format: { digitSeparator: true } },
                            { fieldName: "Edition", label: "Edition" },
                            { fieldName: "InformationCode", label: "Information Code" },
                            { fieldName: "ENCPosted", label: "ENC Posted", format: { dateFormat: "short-date" } },
                            { fieldName: "BSBPosted", label: "BSB Posted", format: { dateFormat: "short-date" } },
                            { fieldName: "Kapp", label: "Kapp" }
                        ]
                    }
                ]
            },
            visible: true
        });

        // Critical Updates Layer (Points) with custom symbols
        // Add = green plus, Delete = red X, others = blue triangle
        const criticalRenderer = new UniqueValueRenderer({
            field: CONFIG.layers.criticalUpdates.symbologyField,
            defaultSymbol: new SimpleMarkerSymbol({
                style: "triangle",
                size: 10,
                color: [59, 130, 246, 0.9],
                outline: { color: [255, 255, 255, 1], width: 1 }
            }),
            uniqueValueInfos: [
                {
                    value: "Add",
                    symbol: new SimpleMarkerSymbol({
                        style: "cross",
                        size: 12,
                        color: [34, 197, 94, 1],
                        outline: { color: [34, 197, 94, 1], width: 3 }
                    }),
                    label: "Add"
                },
                {
                    value: "Change",
                    symbol: new SimpleMarkerSymbol({
                        style: "triangle",
                        size: 10,
                        angle: 90,
                        color: [59, 130, 246, 0.9],
                        outline: { color: [255, 255, 255, 1], width: 1 }
                    }),
                    label: "Change"
                },
                {
                    value: "Delete",
                    symbol: new SimpleMarkerSymbol({
                        style: "x",
                        size: 10,
                        color: [239, 68, 68, 1],
                        outline: { color: [239, 68, 68, 1], width: 3 }
                    }),
                    label: "Delete"
                },
                {
                    value: "Relocate",
                    symbol: new SimpleMarkerSymbol({
                        style: "triangle",
                        size: 10,
                        angle: 90,
                        color: [59, 130, 246, 0.9],
                        outline: { color: [255, 255, 255, 1], width: 1 }
                    }),
                    label: "Relocate"
                },
                {
                    value: "Revise",
                    symbol: new SimpleMarkerSymbol({
                        style: "triangle",
                        size: 10,
                        angle: 90,
                        color: [59, 130, 246, 0.9],
                        outline: { color: [255, 255, 255, 1], width: 1 }
                    }),
                    label: "Revise"
                },
                {
                    value: "Revise & Relocate",
                    symbol: new SimpleMarkerSymbol({
                        style: "triangle",
                        size: 10,
                        angle: 90,
                        color: [59, 130, 246, 0.9],
                        outline: { color: [255, 255, 255, 1], width: 1 }
                    }),
                    label: "Revise & Relocate"
                },
                {
                    value: "Substitute",
                    symbol: new SimpleMarkerSymbol({
                        style: "triangle",
                        size: 10,
                        angle: 90,
                        color: [59, 130, 246, 0.9],
                        outline: { color: [255, 255, 255, 1], width: 1 }
                    }),
                    label: "Substitute"
                }
            ]
        });

        state.layers.criticalUpdates = new FeatureLayer({
            url: CONFIG.layers.criticalUpdates.url,
            title: CONFIG.layers.criticalUpdates.title,
            outFields: CONFIG.layers.criticalUpdates.outFields,
            renderer: criticalRenderer,
            definitionExpression: initialCriticalFilter, // Apply date filter immediately
            popupTemplate: {
                title: "{ItemName}",
                content: [
                    {
                        type: "fields",
                        fieldInfos: [
                            { fieldName: "ActionTaken", label: "Action Taken" },
                            { fieldName: "ItemLabel", label: "Chart Label" },
                            { fieldName: "NM_Document", label: "NM Document" },
                            { fieldName: "NM_Source", label: "NM Source" },
                            { fieldName: "NM_DocumentDate", label: "Document Date", format: { dateFormat: "short-date" } },
                            { fieldName: "Latitude_DMS", label: "Latitude" },
                            { fieldName: "Longitude_DMS", label: "Longitude" },
                            { fieldName: "State", label: "State" },
                            { fieldName: "Region", label: "Region" },
                            { fieldName: "CoastGuardDistrict", label: "Coast Guard District" }
                        ]
                    }
                ]
            },
            visible: true
        });

        // Add layers to map
        state.map.addMany([state.layers.productAOI, state.layers.criticalUpdates]);

        // Wait for layers to load
        await Promise.all([
            state.layers.productAOI.when(),
            state.layers.criticalUpdates.when()
        ]);
    }

    // =========================================
    // Filter Functions
    // =========================================

    async function fetchUniqueInfoCodes() {
        try {
            // Try to get unique values using generateRenderer or direct query
            const url = CONFIG.layers.productAOI.url + '/query';
            const params = new URLSearchParams({
                where: '1=1',
                outFields: CONFIG.layers.productAOI.symbologyField,
                returnDistinctValues: 'true',
                returnGeometry: 'false',
                f: 'json'
            });

            const response = await fetch(url + '?' + params.toString());
            const data = await response.json();

            if (data.error) {
                throw new Error(data.error.message || 'Query failed');
            }

            const infoCodeList = document.getElementById('info-code-list');
            infoCodeList.innerHTML = '';

            // Extract unique codes
            const uniqueCodes = new Set();
            if (data.features && data.features.length > 0) {
                data.features.forEach(feature => {
                    const code = feature.attributes[CONFIG.layers.productAOI.symbologyField];
                    if (code && code.toString().trim() !== '') {
                        uniqueCodes.add(code);
                    }
                });
            }

            // Sort codes alphabetically
            const sortedCodes = Array.from(uniqueCodes).sort();

            if (sortedCodes.length === 0) {
                infoCodeList.innerHTML = '<p class="loading-text">No codes found</p>';
                return;
            }

            let colorIndex = 0;
            sortedCodes.forEach(code => {
                state.uniqueInfoCodes.add(code);

                // Assign color
                const color = CONFIG.colorPalette[colorIndex % CONFIG.colorPalette.length];
                CONFIG.infoCodeColors[code] = color;
                colorIndex++;

                // Create checkbox
                const label = document.createElement('label');
                label.className = 'checkbox-item';
                label.innerHTML = `
                    <input type="checkbox" value="${escapeHtml(code)}" checked>
                    <span class="checkbox-marker" style="--marker-color: ${color};"></span>
                    <span title="${escapeHtml(code)}">${truncateText(code, 25)}</span>
                `;
                infoCodeList.appendChild(label);
            });

            // Update renderer with colors
            updateAOIRenderer();

        } catch (error) {
            console.error("Error fetching InformationCode values:", error);
            // Fallback: provide common known codes
            const fallbackCodes = ['New Edition', 'Print on Demand', 'NTM Correction'];
            const infoCodeList = document.getElementById('info-code-list');
            infoCodeList.innerHTML = '';

            let colorIndex = 0;
            fallbackCodes.forEach(code => {
                state.uniqueInfoCodes.add(code);
                const color = CONFIG.colorPalette[colorIndex % CONFIG.colorPalette.length];
                CONFIG.infoCodeColors[code] = color;
                colorIndex++;

                const label = document.createElement('label');
                label.className = 'checkbox-item';
                label.innerHTML = `
                    <input type="checkbox" value="${escapeHtml(code)}" checked>
                    <span class="checkbox-marker" style="--marker-color: ${color};"></span>
                    <span title="${escapeHtml(code)}">${truncateText(code, 25)}</span>
                `;
                infoCodeList.appendChild(label);
            });

            updateAOIRenderer();
        }
    }

    function updateAOIRenderer() {
        const uniqueValueInfos = Object.entries(CONFIG.infoCodeColors).map(([value, color]) => ({
            value: value,
            symbol: new SimpleFillSymbol({
                color: hexToRgba(color, 0.4),
                outline: { color: hexToRgba(color, 1), width: 2 }
            }),
            label: value
        }));

        state.layers.productAOI.renderer = new UniqueValueRenderer({
            field: CONFIG.layers.productAOI.symbologyField,
            defaultSymbol: new SimpleFillSymbol({
                color: [100, 100, 100, 0.3],
                outline: { color: [100, 100, 100, 1], width: 1 }
            }),
            uniqueValueInfos: uniqueValueInfos
        });
    }

    async function updateInfoCodesForExtent() {
        try {
            if (!state.view || !state.view.extent) return;
            if (!state.layerViews.productAOI) return;

            // Wait for the layerView to finish updating
            if (state.layerViews.productAOI.updating) {
                await new Promise(resolve => {
                    const handle = state.layerViews.productAOI.watch('updating', (updating) => {
                        if (!updating) {
                            handle.remove();
                            resolve();
                        }
                    });
                });
            }

            // Query features in current extent using the layer's existing definitionExpression
            // This honors all applied filters (date range, information codes, etc.)
            const query = {
                geometry: state.view.extent.clone(),
                spatialRelationship: "intersects",
                outFields: [CONFIG.layers.productAOI.symbologyField],
                returnGeometry: false,
                // Use the layer's current definitionExpression to honor all filters
                where: state.layers.productAOI.definitionExpression || '1=1'
            };

            // Perform client-side query on the LayerView
            const results = await state.layerViews.productAOI.queryFeatures(query);

            // Get unique codes visible in extent
            const visibleCodes = new Set();
            if (results.features && results.features.length > 0) {
                results.features.forEach(feature => {
                    const code = feature.attributes[CONFIG.layers.productAOI.symbologyField];
                    if (code && code.toString().trim() !== '') {
                        visibleCodes.add(code);
                    }
                });
            }

            console.log('Visible codes in extent:', visibleCodes.size);

            // Update checkbox visibility based on what's in view
            const checkboxItems = document.querySelectorAll('#info-code-list .checkbox-item');
            checkboxItems.forEach(item => {
                const checkbox = item.querySelector('input[type="checkbox"]');
                const code = checkbox.value;

                if (visibleCodes.size === 0) {
                    // If no features in view, show all codes
                    item.style.display = '';
                } else if (visibleCodes.has(code)) {
                    // Code is visible in current extent - show it
                    item.style.display = '';
                } else {
                    // Code is not visible in current extent - hide it
                    item.style.display = 'none';
                }
            });

        } catch (error) {
            console.error("Error updating info codes for extent:", error);
        }
    }

    function setDefaultDateRange() {
        const today = new Date();
        const ninetyDaysAgo = new Date(today);
        ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);

        const dateFrom = document.getElementById('date-from');
        const dateTo = document.getElementById('date-to');

        dateFrom.value = formatDateForInput(ninetyDaysAgo);
        dateTo.value = formatDateForInput(today);
    }

    function getFilterValues() {
        // Get date range
        const dateFrom = document.getElementById('date-from').value;
        const dateTo = document.getElementById('date-to').value;

        // Get selected InformationCodes
        const infoCodeChecks = document.querySelectorAll('#info-code-list input[type="checkbox"]:checked');
        const infoCodes = Array.from(infoCodeChecks).map(cb => cb.value);

        // Get selected ActionTaken values
        const actionChecks = document.querySelectorAll('#action-taken-list input[type="checkbox"]:checked');
        const actionTaken = Array.from(actionChecks).map(cb => cb.value);

        return { dateFrom, dateTo, infoCodes, actionTaken };
    }

    function buildWhereClause(dateField, categoryField, dateFrom, dateTo, categories) {
        const clauses = [];

        // Date range clause
        if (dateFrom) {
            clauses.push(`${dateField} >= DATE '${dateFrom}'`);
        }
        if (dateTo) {
            // Add one day to include the end date fully
            const endDate = new Date(dateTo);
            endDate.setDate(endDate.getDate() + 1);
            clauses.push(`${dateField} < DATE '${formatDateForInput(endDate)}'`);
        }

        // Category clause
        if (categories && categories.length > 0) {
            const escapedCategories = categories.map(c => `'${c.replace(/'/g, "''")}'`).join(', ');
            clauses.push(`${categoryField} IN (${escapedCategories})`);
        } else {
            // No categories selected = show nothing
            clauses.push('1=0');
        }

        return clauses.length > 0 ? clauses.join(' AND ') : '1=1';
    }

    function applyFilters() {
        showLoading(true);

        const filters = getFilterValues();

        // Build and apply AOI layer filter
        const aoiWhere = buildWhereClause(
            CONFIG.layers.productAOI.dateField,
            CONFIG.layers.productAOI.symbologyField,
            filters.dateFrom,
            filters.dateTo,
            filters.infoCodes
        );
        state.layers.productAOI.definitionExpression = aoiWhere;

        // Build and apply Critical Updates layer filter
        const criticalWhere = buildWhereClause(
            CONFIG.layers.criticalUpdates.dateField,
            CONFIG.layers.criticalUpdates.symbologyField,
            filters.dateFrom,
            filters.dateTo,
            filters.actionTaken
        );
        state.layers.criticalUpdates.definitionExpression = criticalWhere;

        // Update feature counts after a brief delay
        setTimeout(() => {
            updateFeatureCounts();
            showLoading(false);
        }, 500);
    }

    async function updateFeatureCounts() {
        try {
            // Query AOI count - use LAYER (not layerView) to ensure WHERE clause is honored
            const aoiQuery = state.layers.productAOI.createQuery();
            aoiQuery.where = state.layers.productAOI.definitionExpression || '1=1';
            aoiQuery.geometry = state.view.extent;
            aoiQuery.spatialRelationship = "intersects";

            console.log('AOI Query WHERE:', aoiQuery.where);
            const aoiCount = await state.layers.productAOI.queryFeatureCount(aoiQuery);
            document.getElementById('aoi-count').textContent = aoiCount.toLocaleString();

            // Query Critical Updates count - use LAYER (not layerView) to ensure WHERE clause is honored
            const criticalQuery = state.layers.criticalUpdates.createQuery();
            criticalQuery.where = state.layers.criticalUpdates.definitionExpression || '1=1';
            criticalQuery.geometry = state.view.extent;
            criticalQuery.spatialRelationship = "intersects";

            console.log('Critical Query WHERE:', criticalQuery.where);
            const criticalCount = await state.layers.criticalUpdates.queryFeatureCount(criticalQuery);
            document.getElementById('critical-count').textContent = criticalCount.toLocaleString();

        } catch (error) {
            console.error("Error updating feature counts:", error);
        }
    }

    function resetFilters() {
        // Reset date range to default
        setDefaultDateRange();

        // Check all InformationCode checkboxes
        document.querySelectorAll('#info-code-list input[type="checkbox"]').forEach(cb => {
            cb.checked = true;
        });

        // Check all ActionTaken checkboxes
        document.querySelectorAll('#action-taken-list input[type="checkbox"]').forEach(cb => {
            cb.checked = true;
        });

        // Apply the filters
        applyFilters();
    }

    // =========================================
    // Basemap Toggle
    // =========================================

    function toggleBasemap(basemapId) {
        const btnNoaa = document.getElementById('btn-noaa');
        const btnHybrid = document.getElementById('btn-hybrid');

        if (basemapId === 'noaa-enc') {
            state.layers.noaaBasemap.visible = true;
            state.map.basemap = 'oceans'; // Use oceans as base under NOAA charts
            btnNoaa.classList.add('active');
            btnHybrid.classList.remove('active');
        } else {
            state.layers.noaaBasemap.visible = false;
            state.map.basemap = 'hybrid';
            btnNoaa.classList.remove('active');
            btnHybrid.classList.add('active');
        }
    }

    // =========================================
    // Event Listeners
    // =========================================

    function setupEventListeners() {
        // Debounced auto-apply function
        const debouncedApply = debounce(() => {
            applyFilters();
        }, 500);

        // Basemap toggle
        document.getElementById('btn-noaa').addEventListener('click', () => toggleBasemap('noaa-enc'));
        document.getElementById('btn-hybrid').addEventListener('click', () => toggleBasemap('hybrid'));

        // Layer toggles
        document.getElementById('toggle-aoi').addEventListener('change', (e) => {
            state.layers.productAOI.visible = e.target.checked;
        });

        document.getElementById('toggle-critical').addEventListener('change', (e) => {
            state.layers.criticalUpdates.visible = e.target.checked;
        });

        // Apply filters button (kept for manual override)
        document.getElementById('apply-filters').addEventListener('click', applyFilters);

        // Reset filters button
        document.getElementById('reset-filters').addEventListener('click', resetFilters);

        // Auto-apply on date change
        document.getElementById('date-from').addEventListener('change', debouncedApply);
        document.getElementById('date-to').addEventListener('change', debouncedApply);

        // Auto-apply on action taken checkbox change
        document.getElementById('action-taken-list').addEventListener('change', debouncedApply);

        // Auto-apply on info code checkbox change (using event delegation)
        document.getElementById('info-code-list').addEventListener('change', debouncedApply);

        // Select All buttons
        document.querySelectorAll('.select-all-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const target = e.target.dataset.target;
                const listId = target === 'info-code' ? 'info-code-list' : 'action-taken-list';
                const checkboxes = document.querySelectorAll(`#${listId} input[type="checkbox"]`);
                const allChecked = Array.from(checkboxes).every(cb => cb.checked);

                checkboxes.forEach(cb => {
                    cb.checked = !allChecked;
                });

                e.target.textContent = allChecked ? 'All' : 'None';

                // Auto-apply after select all/none
                debouncedApply();
            });
        });

        // Sidebar toggle for mobile
        const sidebarToggle = document.getElementById('sidebar-toggle');
        const sidebar = document.getElementById('sidebar');

        sidebarToggle.addEventListener('click', () => {
            sidebar.classList.toggle('open');
        });

        // Close sidebar on map click (mobile)
        state.view.on('click', () => {
            if (window.innerWidth <= 768) {
                sidebar.classList.remove('open');
            }
        });
    }

    // =========================================
    // Utility Functions
    // =========================================

    function hexToRgba(hex, alpha) {
        const r = parseInt(hex.slice(1, 3), 16);
        const g = parseInt(hex.slice(3, 5), 16);
        const b = parseInt(hex.slice(5, 7), 16);
        return [r, g, b, alpha];
    }

    function formatDateForInput(date) {
        return date.toISOString().split('T')[0];
    }

    function escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    function truncateText(text, maxLength) {
        if (text.length <= maxLength) return text;
        return text.substring(0, maxLength) + '...';
    }

    function debounce(func, wait) {
        let timeout;
        return function executedFunction(...args) {
            const later = () => {
                clearTimeout(timeout);
                func(...args);
            };
            clearTimeout(timeout);
            timeout = setTimeout(later, wait);
        };
    }

    function showLoading(show) {
        const overlay = document.getElementById('loading-overlay');
        if (show) {
            overlay.classList.add('active');
        } else {
            overlay.classList.remove('active');
        }
        state.isLoading = show;
    }

    // =========================================
    // Start Application
    // =========================================

    init();
});
