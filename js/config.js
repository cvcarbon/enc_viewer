/**
 * NTM Viewer Configuration
 */

const CONFIG = {
    // Feature Layer URLs
    layers: {
        productAOI: {
            url: 'https://gis.charttools.noaa.gov/arcgis/rest/services/MarineChart_Services/beta_product_aoi_updates/FeatureServer/0',
            title: 'Product AOI',
            symbologyField: 'InformationCode',
            dateField: 'ENCPosted',
            outFields: ['OBJECTID', 'SourceID', 'InformationCode', 'OnTiff', 'ENCPosted', 'BSBPosted', 'Chart', 'Kapp', 'IECode', 'Edition', 'Scale', 'Title']
        },
        criticalUpdates: {
            url: 'https://gis.charttools.noaa.gov/arcgis/rest/services/MarineChart_Services/beta_notice_to_mariner_critical_updates/FeatureServer/0',
            title: 'Critical Updates',
            symbologyField: 'ActionTaken',
            dateField: 'NM_DocumentDate',
            outFields: ['OBJECTID', 'AddDate', 'ActionTaken', 'CartographicCode', 'NM_Source', 'NM_Document', 'NM_DocumentDate', 'ItemName', 'ItemLabel', 'Latitude', 'Longitude', 'Latitude_DMS', 'Longitude_DMS', 'State', 'CoastGuardDistrict', 'Region']
        }
    },

    // NOAA Charts Basemap
    basemaps: {
        noaaENC: {
            url: 'https://gis.charttools.noaa.gov/arcgis/rest/services/MarineChart_Services/NOAACharts/MapServer',
            title: 'NOAA Charts'
        }
    },

    // Initial map view
    initialView: {
        center: [-95, 35], // Center of US
        zoom: 4
    },

    // ActionTaken color scheme
    actionColors: {
        'Add': '#22c55e',
        'Change': '#3b82f6',
        'Delete': '#ef4444',
        'Relocate': '#f97316',
        'Revise': '#a855f7',
        'Revise & Relocate': '#ec4899',
        'Substitute': '#14b8a6'
    },

    // InformationCode color scheme (will be dynamically populated)
    infoCodeColors: {},

    // Color palette for dynamic assignment
    colorPalette: [
        '#06b6d4', '#8b5cf6', '#f59e0b', '#10b981', '#f43f5e',
        '#6366f1', '#84cc16', '#ec4899', '#14b8a6', '#f97316',
        '#a855f7', '#22c55e', '#3b82f6', '#eab308', '#ef4444'
    ],

    // Query settings
    query: {
        maxFeatures: 2000,
        debounceMs: 300
    }
};
