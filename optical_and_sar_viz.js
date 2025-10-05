// Define your parameters
// var aoi = ee.Geometry.Rectangle([-119.25, 34.0, -118.5, 34.3]); // Replace with your AOI
var preFireStart = '2024-07-18';
var preFireEnd = '2024-07-24';
var postFireStart = '2024-09-26';
var postFireEnd = '2024-10-01';

// Load and filter Sentinel-1 GRD collection:cite[2]
var s1 = ee.ImageCollection('COPERNICUS/S1_GRD')
  .filterBounds(aoi)
  .filter(ee.Filter.eq('instrumentMode', 'IW')) // Interferometric Wide Swath mode over land:cite[2]
  .filter(ee.Filter.eq('orbitProperties_pass', 'DESCENDING')) // Ensure consistent orbit:cite[6]
  .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VV'))
  .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VH'));

// Create pre-fire and post-fire median composites:cite[3]
var preFire = s1.filterDate(preFireStart, preFireEnd).median().clip(aoi);
var postFire = s1.filterDate(postFireStart, postFireEnd).median().clip(aoi);

// Select the VV and VH bands for visualization
var preFireVV = preFire.select('VV');
var preFireVH = preFire.select('VH');
var postFireVV = postFire.select('VV');
var postFireVH = postFire.select('VH');

// Set visualization parameters for VV and VH bands:cite[7]
var visParamsVV = {min: -25, max: 0, palette: ['red', 'yellow', 'green']};
var visParamsVH = {min: -25, max: 0, palette: ['blue', 'white', 'purple']};

// Center the map and add layers
Map.centerObject(aoi, 10);
Map.addLayer(preFireVV, visParamsVV, 'Pre-fire VV');
Map.addLayer(postFireVV, visParamsVV, 'Post-fire VV');
Map.addLayer(preFireVH, visParamsVH, 'Pre-fire VH');
Map.addLayer(postFireVH, visParamsVH, 'Post-fire VH');

// Add AOI outline
Map.addLayer(aoi, {color: 'FF0000'}, 'AOI Outline');

// Print image information to the console
print('Pre-fire image (VV band):', preFireVV);
print('Post-fire image (VV band):', postFireVV);

// ==========================================================
// ADVANCED MULTIPOLARIZATION ANALYSIS
// ==========================================================

// Calculate VV/VH ratio for enhanced feature detection:cite[10]
function addRatioBand(image) {
  var ratio = image.select('VV').divide(image.select('VH')).rename('VV/VH');
  return image.addBands(ratio);
}

var preFireWithRatio = addRatioBand(preFire);
var postFireWithRatio = addRatioBand(postFire);

// Display ratio bands
Map.addLayer(preFireWithRatio.select('VV/VH'), {min: 0, max: 5, palette: ['blue', 'white', 'red']}, 'Pre-fire VV/VH Ratio');
Map.addLayer(postFireWithRatio.select('VV/VH'), {min: 0, max: 5, palette: ['blue', 'white', 'red']}, 'Post-fire VV/VH Ratio');

// Create RGB composite showing multiple polarizations:cite[9]
var preFireRGB = ee.Image.rgb(
  preFire.select('VV'),      // Red: VV
  preFire.select('VH'),      // Green: VH  
  preFire.select('VV').divide(preFire.select('VH'))  // Blue: VV/VH ratio
).rename(['pre_R', 'pre_G', 'pre_B']);

var postFireRGB = ee.Image.rgb(
  postFire.select('VV'),     // Red: VV
  postFire.select('VH'),     // Green: VH
  postFire.select('VV').divide(postFire.select('VH')) // Blue: VV/VH ratio
).rename(['post_R', 'post_G', 'post_B']);

Map.addLayer(preFireRGB, {min: [-20, -20, 0], max: [0, 0, 2]}, 'Pre-fire RGB Composite');
Map.addLayer(postFireRGB, {min: [-20, -20, 0], max: [0, 0, 2]}, 'Post-fire RGB Composite');
