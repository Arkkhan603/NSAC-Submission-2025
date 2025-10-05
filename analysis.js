// ==========================================================
// Sentinel-1 Dual-Pol + Sentinel-2 NBR + Unsupervised Classification
// Robust version: safe medians, guarded lists, stable band names
// ==========================================================

// ---- USER INPUTS ----
// var aoi = /* your AOI FeatureCollection or Geometry */;
var preFireStart  = '2024-07-20';
var preFireEnd    = '2024-07-24';
var postFireStart = '2024-09-26';
var postFireEnd   = '2024-10-01';
var passDirection = 'DESCENDING';
Map.centerObject(aoi, 10);

// ---- HELPERS ----

// safeMedian: ensure an image with the expected bands is returned even if the collection is empty.
// col: ee.ImageCollection
// bands: array of band names to select and rename (JS array e.g. ['VV','VH'])
// fallbackValues: JS array of numeric fallback values for constant image of same length
function safeMedian(col, bands, fallbackValues) {
  return ee.Image(ee.Algorithms.If(
    col.size().gt(0),
    col.select(bands).median().clip(aoi).rename(bands),
    ee.Image.constant(fallbackValues).rename(bands).clip(aoi)
  ));
}

// safeListMap: run a map-like operation over an ImageCollection only if non-empty.
// col: ee.ImageCollection, fn: function(index, list) -> element, returns ee.List (JS)
function safeMapOverCollection(col, mapFn) {
  var size = col.size();
  return ee.Algorithms.If(
    size.gt(0),
    ee.List.sequence(0, size.subtract(1)).map(function(i) {
      var img = ee.Image(col.toList(size).get(i));
      return mapFn(ee.Number(i), img);
    }),
    ee.List([])
  );
}

// ui legend helper (keeps your legend style)
function addLegend(title, palette, labels, position) {
  var legend = ui.Panel({style: {position: position || 'bottom-left', padding:'8px'}});
  legend.add(ui.Label({value: title, style:{fontWeight:'bold', fontSize:'14px', margin:'0 0 4px 0'}}));
  for (var i=0; i<palette.length; i++) {
    var colorBox = ui.Label({
      style: {backgroundColor: palette[i], padding: '8px', margin: '0 4px 4px 0'}
    });
    var desc = ui.Label({value: labels[i], style:{margin: '0 0 4px 0'}});
    legend.add(ui.Panel([colorBox, desc], ui.Panel.Layout.Flow('horizontal')));
  }
  Map.add(legend);
}

// ---- 1) S1 COLLECTION ----
var s1 = ee.ImageCollection('COPERNICUS/S1_GRD')
  .filterBounds(aoi)
  .filter(ee.Filter.eq('instrumentMode','IW'))
  .filter(ee.Filter.eq('orbitProperties_pass', passDirection))
  .filter(ee.Filter.listContains('transmitterReceiverPolarisation','VV'))
  .filter(ee.Filter.listContains('transmitterReceiverPolarisation','VH'))
  .map(function(img){
    // ensure only VV,VH are present for consistency
    return img.select(['VV','VH']).copyProperties(img, ['system:time_start']);
  });

// Safe pre/post medians for S1 with explicit band names
var s1_pre_full = safeMedian(s1.filterDate(preFireStart, preFireEnd), ['VV','VH'], [0,0]).rename(['VV_pre','VH_pre']);
var s1_post_median = safeMedian(s1.filterDate(postFireStart, postFireEnd), ['VV','VH'], [0,0]).rename(['VV_post','VH_post']);

// Differences (pre - post) (note consistent bands)
var dVV = s1_pre_full.select('VV_pre').subtract(s1_post_median.select('VV_post')).rename('dVV');
var dVH = s1_pre_full.select('VH_pre').subtract(s1_post_median.select('VH_post')).rename('dVH');

Map.addLayer(dVV, {min:-6, max:6, palette:['blue','white','red']}, 'VV Difference');
Map.addLayer(dVH, {min:-6, max:6, palette:['blue','white','red']}, 'VH Difference');

// ---- 2) Sentinel-2: compute NBR safely ----
var s2 = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED').filterBounds(aoi);

// Add NBR band to each S2 image, guard SCL clouds if present
function imageWithNBR(img) {
  // apply SCL mask if exists
  var bands = img.bandNames();
  var imgMasked = ee.Algorithms.If(
    bands.contains('SCL'),
    img.updateMask(img.select('SCL').neq(3).and(img.select('SCL').neq(8)).and(img.select('SCL').neq(9)).and(img.select('SCL').neq(10)).and(img.select('SCL').neq(11))),
    img
  );
  imgMasked = ee.Image(imgMasked);
  var nbr = imgMasked.normalizedDifference(['B8','B12']).rename('NBR');
  return imgMasked.addBands(nbr).copyProperties(img, ['system:time_start']);
}

var s2_withNBR = s2.map(imageWithNBR);

// Safe median NBR composites
var preNBR = safeMedian(s2_withNBR.filterDate(preFireStart, preFireEnd), ['NBR'], [0]).select('NBR');
var postNBR = safeMedian(s2_withNBR.filterDate(postFireStart, postFireEnd), ['NBR'], [0]).select('NBR');

var dNBR = preNBR.subtract(postNBR).rename('dNBR');

Map.addLayer(preNBR, {min:-0.5, max:0.8, palette:['brown','yellow','green']}, 'Pre-fire NBR');
Map.addLayer(postNBR, {min:-0.5, max:0.8, palette:['brown','yellow','green']}, 'Post-fire NBR');
Map.addLayer(dNBR, {min:-0.5, max:1, palette:['white','orange','red','black']}, 'dNBR');

// ---- 3) Unsupervised classification using dVV + dVH + dNBR ----
var featureImg = ee.Image.cat([dVV, dVH, dNBR]).float();

// sample training (safe: reduce risk of empty sample)
var training = featureImg.sample({region:aoi, scale:30, numPixels:2000, tileScale:4});
var clusterer = ee.Clusterer.wekaKMeans(4).train(training);
var classified = featureImg.cluster(clusterer);
Map.addLayer(classified.randomVisualizer(), {}, 'Unsupervised Classification');

// ---- 4) LEGENDS ----
addLegend('VV Difference', ['blue','white','red'], ['Decrease','No Change','Increase'], 'bottom-left');
addLegend('VH Difference', ['blue','white','red'], ['Decrease','No Change','Increase'], 'bottom-center');
addLegend('Burn Severity (dNBR)', ['white','green','yellow','orange','red'],
  ['Unburned','Low (0–0.1)','Mod-low (0.1–0.27)','Mod-high (0.27–0.44)','High (>0.44)'], 'bottom-right');
addLegend('NBR (Veg Health)', ['brown','yellow','green'], ['Bare/Scorched','Stressed Veg','Healthy Veg'], 'top-left');
addLegend('Unsupervised Classes', ['#1f77b4','#ff7f0e','#2ca02c','#d62728'],
  ['Low','Mod-Low','Mod-High','High'], 'top-right');

Map.addLayer(aoi, {color:'black', fillColor: '00000000'}, "AOI Outline");

// ---- 5) Time-series burned area (S1 post images) - robustly handled ----

// Prepare s1_post collection (images to iterate)
var s1_post_col = s1.filterDate(postFireStart, postFireEnd).sort('system:time_start');
var s1_post_size = s1_post_col.size();

// Build burnedFeatures only if s1_post_col has images
var burnedFeaturesList = ee.Algorithms.If(
  s1_post_size.gt(0),
  ee.List.sequence(0, s1_post_size.subtract(1)).map(function(i) {
    var img = ee.Image(s1_post_col.toList(s1_post_size).get(i)).select(['VV','VH']).clip(aoi);

    // Combined change index: dVV + dVH (use pre median)
    var dVV_i = s1_pre_full.select('VV_pre').subtract(img.select('VV')).rename('dVV_i');
    var dVH_i = s1_pre_full.select('VH_pre').subtract(img.select('VH')).rename('dVH_i');

    var combinedIndex = dVV_i.add(dVH_i).rename('combinedIndex');

    // Burn mask with explicit band name 'burn_px'
    var burnMask = combinedIndex.gt(3).rename('burn_px');

    // Burned area in km^2 (reduceRegion using known band 'burn_px')
    var burnedArea = ee.Number(
      burnMask.multiply(ee.Image.pixelArea()).divide(1e6)
        .reduceRegion({
          reducer: ee.Reducer.sum(),
          geometry: aoi,
          scale: 30,
          maxPixels: 1e13,
          bestEffort: true
        }).get('burn_px')
    );

    return ee.Feature(null, {
      'date': img.date().format('YYYY-MM-dd'),
      'burned_area_sqkm': burnedArea,
      'system:time_start': img.get('system:time_start')
    });
  }),
  ee.List([]) // if no images, return empty list
);

// === REPLACE THIS SECTION ===
// FIXED: Convert List to FeatureCollection properly for both collections
var burnedAreaFeatureCollection = ee.FeatureCollection(ee.List(burnedFeaturesList));

// Chart: burned area per post acquisition (only prints valid data)
var chart1 = ui.Chart.feature.byFeature(burnedAreaFeatureCollection, 'date', ['burned_area_sqkm'])
    .setChartType('ColumnChart')
    .setOptions({
      title: 'Burned Area (km²) from Sentinel-1 SAR (VV+VH) - Post acquisitions',
      hAxis: {title: 'Acquisition Date', slantedText:true},
      vAxis: {title: 'Burned Area (km²)'},
      colors: ['#d62728'],
      legend: {position: 'none'},
      bar: {groupWidth: '80%'},
      chartArea: {width: '85%', height: '70%'}
    });

print(chart1);
print('Number of SAR acquisitions in fire period (post):', s1_post_size);

// ---- 6) Full S1 period (pre -> post) burned area per acquisition ----
var s1_all = s1.filterDate(preFireStart, postFireEnd).sort('system:time_start');
var s1_all_size = s1_all.size();

var burnedListAll = ee.Algorithms.If(
  s1_all_size.gt(0),
  ee.List.sequence(0, s1_all_size.subtract(1)).map(function(i) {
    var img = ee.Image(s1_all.toList(s1_all_size).get(i)).select(['VV','VH']).clip(aoi);

    var dVV_all = s1_pre_full.select('VV_pre').subtract(img.select('VV')).rename('dVV_all');
    var burnMaskVV = dVV_all.gt(0.5).rename('burnedVV'); // threshold tuneable

    var burnedVV = ee.Number(
      burnMaskVV.multiply(ee.Image.pixelArea()).divide(1e6)
        .reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: 30, maxPixels: 1e13, bestEffort: true}).get('burnedVV')
    );

    var dVH_all = s1_pre_full.select('VH_pre').subtract(img.select('VH')).rename('dVH_all');
    var burnMaskVH = dVH_all.gt(0.5).rename('burnedVH');

    var burnedVH = ee.Number(
      burnMaskVH.multiply(ee.Image.pixelArea()).divide(1e6)
        .reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: 30, maxPixels: 1e13, bestEffort: true}).get('burnedVH')
    );

    return ee.Feature(null, {
      'date': img.date().format('YYYY-MM-dd'),
      'burned_area_VV': burnedVV,
      'burned_area_VH': burnedVH,
      'system:time_start': img.get('system:time_start')
    });
  }),
  ee.List([])
);


var burnedAreaFC = ee.FeatureCollection(ee.List(burnedListAll));

var chart2 = ui.Chart.feature.byFeature(burnedAreaFC, 'date', ['burned_area_VV','burned_area_VH'])
  .setChartType('ColumnChart')
  .setOptions({
    title: 'Burned Area (km²) per SAR Acquisition - VV vs VH (full period)',
    hAxis: {title: 'Acquisition Date', slantedText:true},
    vAxis: {title: 'Burned Area (km²)'},
    colors: ['#1f77b4', '#ff7f0e'],
    bar: {groupWidth: '70%'},
    chartArea: {width: '85%', height: '70%'}
  });

print(chart2);
print('Number of SAR acquisitions in period (all):', s1_all_size);

// ---- 7) Combined burned mask using pre/post medians (final burned pixels) ----
// Use pre/post medians computed earlier (s1_pre_full, s1_post_median)
var dVV_final = s1_pre_full.select('VV_pre').subtract(s1_post_median.select('VV_post'));
var dVH_final = s1_pre_full.select('VH_pre').subtract(s1_post_median.select('VH_post'));
var combinedIndex_final = dVV_final.add(dVH_final).rename('combinedIndex_final');
var burnedMask_final = combinedIndex_final.gt(1.5); // tune threshold

Map.addLayer(burnedMask_final.updateMask(burnedMask_final), {min:0,max:1,palette:['white','red']}, 'Burned Pixels - final');
Map.addLayer(s1_pre_full.select('VV_pre'), {min:-25, max:0}, 'Pre-Fire VV (context)');



// ==========================================================
// BURN PROGRESSION BAR CHART USING SENTINEL-2 NBR
// ==========================================================

// Function to calculate burned area for a specific date range
function calculateBurnedArea(startDate, endDate, periodName) {
  // Get NBR composite for the period
  var nbrComposite = safeMedian(s2_withNBR.filterDate(startDate, endDate), ['NBR'], [0]);
  
  // Calculate dNBR relative to pre-fire baseline
  var dNBR_period = preNBR.subtract(nbrComposite).rename('dNBR');
  
  // Apply burn threshold (USGS standard: > 0.1 indicates burning)
  var burnedMask = dNBR_period.gt(0.1);
  
  // Calculate burned area in km²
  var burnedArea = burnedMask.multiply(ee.Image.pixelArea()).divide(1e6)
    .reduceRegion({
      reducer: ee.Reducer.sum(),
      geometry: aoi,
      scale: 20, // Sentinel-2 resolution
      maxPixels: 1e13,
      bestEffort: true
    }).get('dNBR');
  
  return ee.Feature(null, {
    'period': periodName,
    'start_date': startDate,
    'end_date': endDate,
    'burned_area_km2': burnedArea,
    'date_display': ee.Date(startDate).format('MMM dd')
  });
}

// Define time periods for progression analysis
var timePeriods = [
  {start: '2024-07-25', end: '2024-07-31', name: 'Week 1'},
  {start: '2024-08-01', end: '2024-08-07', name: 'Week 2'},
  {start: '2024-08-08', end: '2024-08-14', name: 'Week 3'},
  {start: '2024-08-15', end: '2024-08-21', name: 'Week 4'},
  {start: '2024-08-22', end: '2024-08-28', name: 'Week 5'},
  {start: '2024-08-29', end: '2024-09-04', name: 'Week 6'},
  {start: '2024-09-05', end: '2024-09-11', name: 'Week 7'},
  {start: '2024-09-12', end: '2024-09-18', name: 'Week 8'},
  {start: '2024-09-19', end: '2024-09-25', name: 'Week 9'},
  {start: '2024-09-26', end: '2024-09-28', name: 'Final'}
];

// Calculate burned area for each period
var progressionFeatures = timePeriods.map(function(period) {
  return calculateBurnedArea(period.start, period.end, period.name);
});

// Convert to FeatureCollection
var progressionFC = ee.FeatureCollection(progressionFeatures);

// Create burn progression bar chart
var progressionChart = ui.Chart.feature.byFeature({
  features: progressionFC,
  xProperty: 'period',
  yProperties: ['burned_area_km2']
})
.setChartType('ColumnChart')
.setOptions({
  title: 'Burn Progression Over Time (NBR-based)',
  hAxis: {
    title: 'Time Period',
    slantedText: true,
    slantedTextAngle: 45,
    textStyle: {fontSize: 12}
  },
  vAxis: {
    title: 'Burned Area (km²)',
    titleTextStyle: {italic: false, bold: true}
  },
  colors: ['#d62728'],
  legend: {position: 'none'},
  bar: {groupWidth: '80%'},
  chartArea: {width: '85%', height: '70%', left: 100, top: 50}
});

// Print the chart
print('Burn Progression Chart (NBR):', progressionChart);

// Calculate and print cumulative statistics
var totalBurned = progressionFC.aggregate_sum('burned_area_km2');
print('Total burned area across all periods (km²):', totalBurned);

// Optional: Display the most recent burn mask
var finalBurnMask = calculateBurnedArea('2024-09-26', '2024-09-28', 'Final');
Map.addLayer(finalBurnMask, {palette: ['red']}, 'Final Burn Mask (NBR)');
// ---- End of script ----

