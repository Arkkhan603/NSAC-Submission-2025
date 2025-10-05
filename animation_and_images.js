// ==========================================================
// Pre/Post Fire SAR Visualization + Animation Export
// ==========================================================

// 1) DEFINE PARAMETERS
// var aoi = ee.Geometry.Rectangle([-119.25, 34.0, -118.5, 34.3]); // Replace with your AOI
var preFireStart = '2024-07-20';
var preFireEnd = '2024-07-24';
var postFireStart = '2024-09-26'; 
var postFireEnd = '2024-10-01';
var passDirection = 'DESCENDING';

Map.centerObject(aoi, 10);

// ==========================================================
// 2) SENTINEL-1 SAR PROCESSING
// ==========================================================

// Filter Sentinel-1 collection :cite[1]:cite[5]
var s1 = ee.ImageCollection('COPERNICUS/S1_GRD')
  .filterBounds(aoi)
  .filter(ee.Filter.eq('instrumentMode', 'IW'))
  .filter(ee.Filter.eq('orbitProperties_pass', passDirection))
  .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VV'))
  .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VH'));

// Create pre-fire and post-fire composites
var preFireSAR = s1.filterDate(preFireStart, preFireEnd)
                   .median()
                   .clip(aoi);

var postFireSAR = s1.filterDate(postFireStart, postFireEnd)
                    .median()
                    .clip(aoi);

// Calculate differences
var diffVV = preFireSAR.select('VV').subtract(postFireSAR.select('VV')).rename('dVV');
var diffVH = preFireSAR.select('VH').subtract(postFireSAR.select('VH')).rename('dVH');

// ==========================================================
// 3) SENTINEL-2 OPTICAL PROCESSING
// ==========================================================

// Filter Sentinel-2 collection :cite[8]
var s2 = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
  .filterBounds(aoi)
  .filterDate(preFireStart, postFireEnd)
  .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 20));

// Add NBR calculation for burn severity monitoring :cite[8]
var s2WithNBR = s2.map(function(image) {
  var nbr = image.normalizedDifference(['B8', 'B12']).rename('NBR');
  return image.addBands(nbr);
});

// Create cloud-free composites
var preFireOptical = s2WithNBR.filterDate(preFireStart, preFireEnd)
                              .median()
                              .clip(aoi);

var postFireOptical = s2WithNBR.filterDate(postFireStart, postFireEnd)
                               .median()
                               .clip(aoi);

// ==========================================================
// 4) VISUALIZE RESULTS ON MAP
// ==========================================================

// Display SAR images
Map.addLayer(preFireSAR.select('VV'), {min: -25, max: 0, palette: ['red', 'yellow', 'green']}, 'Pre-fire SAR VV');
Map.addLayer(postFireSAR.select('VV'), {min: -25, max: 0, palette: ['red', 'yellow', 'green']}, 'Post-fire SAR VV');
Map.addLayer(diffVV, {min: -5, max: 5, palette: ['blue', 'white', 'red']}, 'VV Difference');

// Display optical images
var opticalVis = {bands: ['B4', 'B3', 'B2'], min: 0, max: 3000};
Map.addLayer(preFireOptical, opticalVis, 'Pre-fire Optical');
Map.addLayer(postFireOptical, opticalVis, 'Post-fire Optical');

// Display NBR for burn severity :cite[8]
var nbrVis = {min: -0.5, max: 0.8, palette: ['brown', 'yellow', 'green']};
Map.addLayer(preFireOptical.select('NBR'), nbrVis, 'Pre-fire NBR');
Map.addLayer(postFireOptical.select('NBR'), nbrVis, 'Post-fire NBR');

// Add AOI outline
Map.addLayer(aoi, {color: 'yellow', fillColor: '00000000'}, 'AOI Outline');

// ==========================================================
// 5) CREATE AND EXPORT ANIMATIONS
// ==========================================================

// Prepare SAR animation collection :cite[3]:cite[6]
var sarAnimation = s1.filterDate(preFireStart, postFireEnd)
  .select('VV')
  .map(function(image) {
    return image.visualize({
      bands: ['VV'],
      min: -25,
      max: 0,
      palette: ['red', 'yellow', 'green']
    }).clip(aoi)
    .copyProperties(image, ['system:time_start']);
  });

// Prepare optical animation collection :cite[3]:cite[6]
var opticalAnimation = s2.filterDate(preFireStart, postFireEnd)
  .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 30))
  .map(function(image) {
    return image.visualize({
      bands: ['B4', 'B3', 'B2'],
      min: 0,
      max: 3000
    }).clip(aoi)
    .copyProperties(image, ['system:time_start']);
  });

Export.video.toDrive({
  collection: sarAnimation,
  description: 'SAR_Fire_Animation',
  folder: 'EarthEngine_Exports',  // Optional: Organize in Google Drive folder
  fileNamePrefix: 'sar_fire_progression',  // Optional: Custom filename
  dimensions: 720,
  framesPerSecond: 2,
  region: aoi
});
// Export optical animation to Google Drive :cite[3]
Export.video.toDrive({
  collection: opticalAnimation,
  description: 'Optical_Fire_Animation',
  dimensions: 720,
  framesPerSecond: 2,
  region: aoi
});

// ==========================================================
// 6) PRINT DIAGNOSTIC INFORMATION
// ==========================================================

print('SAR collection size:', s1.filterDate(preFireStart, postFireEnd).size());
print('Optical collection size:', s2.filterDate(preFireStart, postFireEnd).size());
print('Pre-fire SAR image:', preFireSAR);
print('Post-fire SAR image:', postFireSAR);

