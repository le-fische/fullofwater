// src/server/api-dispatcher.ts
import crypto2 from "crypto";

// src/server/db/driver-database.ts
import fs from "fs";
import path from "path";
import crypto from "crypto";

// src/common/types.ts
var DEFAULT_CAR_SETUP = {
  rearWingAngleDeg: 10,
  frontSplitterClicks: 3,
  frontRideHeightMm: 60,
  rearRideHeightMm: 72,
  drsEnabled: false,
  finalDriveRatio: 3.44,
  gearRatioSet: "standard",
  upshiftRpm: 8800,
  frontSpringNPerM: 125e3,
  rearSpringNPerM: 145e3,
  frontAntiRollNmPerRad: 95e3,
  rearAntiRollNmPerRad: 75e3,
  rideHeightOffsetM: 0,
  frontBumpstopRangeMm: 18,
  rearBumpstopRangeMm: 22,
  frontBumpstopRateNPerMm: 500,
  rearBumpstopRateNPerMm: 500,
  frontBumpSlow: 1,
  frontBumpFast: 1,
  frontReboundSlow: 1,
  frontReboundFast: 1,
  rearBumpSlow: 1,
  rearBumpFast: 1,
  rearReboundSlow: 1,
  rearReboundFast: 1,
  frontCamberDeg: -3.2,
  rearCamberDeg: -2.6,
  frontToeDeg: -0.08,
  rearToeDeg: 0.16,
  casterDeg: 10.5,
  diffPreloadNm: 90,
  diffPowerLock: 0.75,
  diffCoastLock: 0.45,
  steeringRatio: 13.5,
  frontBrakeBias: 0.57,
  maxBrakeTorqueNm: 6800,
  brakePadCompound: 2,
  brakeDuctFront: 3,
  brakeDuctRear: 3,
  tireCompound: "slick_medium",
  tirePressureBarFront: 1.72,
  tirePressureBarRear: 1.72,
  tcLevel: 6,
  tcCutLevel: 5,
  absLevel: 8,
  absEnabled: true,
  ecuMap: "race",
  espGain: 0.45,
  counterSteerGain: 0.3,
  highSpeedLockFraction: 0.35,
  fuelLoadL: 60
};

// scripts/track-pipeline/circuits.json
var circuits_default = {
  version: 1,
  defaultCircuit: "nordschleife",
  circuits: [
    {
      id: "nordschleife",
      name: "N\xFCrburgring Nordschleife",
      shortName: "Nordschleife",
      country: "DE",
      location: "N\xFCrburg, Germany",
      aliases: ["nurburgring_nordschleife"],
      osmQueryName: "N\xFCrburgring Nordschleife",
      source: "existing",
      artifactDirectory: "nordschleife",
      osmFileId: "nordschleife",
      origin: { lat: 50.36399, lon: 6.96253 },
      startFinish: { lat: 50.3341, lon: 6.9426 },
      bbox: [50.3, 6.9, 50.39, 7.06],
      expectedLengthM: 20832,
      trackWidthM: 10,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 40,
      chunkTargetLengthM: 2e3,
      minChunkCount: 11,
      maxChunkCount: 11,
      biome: "forest_europe",
      racingDirection: 1,
      seed: 20710,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [{ name: "GP paddock", points: [[-1310, 3200], [-1130, 3200], [-1130, 3440], [-1310, 3440]] }],
      gravelIntervals: [{ side: "left", start: 3800, end: 4020 }, { side: "right", start: 5040, end: 5260 }, { side: "left", start: 7400, end: 7580 }, { side: "left", start: 8120, end: 8290 }, { side: "both", start: 14e3, end: 14450 }, { side: "left", start: 20200, end: 20420 }],
      concreteIntervals: [{ start: 7320, end: 7480 }, { start: 7800, end: 8060 }, { start: 11500, end: 12250 }, { start: 15e3, end: 15260 }],
      graffitiIntervals: [{ start: 800, end: 1400 }, { start: 4950, end: 5350 }, { start: 11800, end: 12300 }, { start: 14e3, end: 14500 }, { start: 14800, end: 15600 }, { start: 16300, end: 16700 }],
      bankedSegments: [{ name: "Caracciola-Karussell", center: 13150, length: 150, angleDeg: 33 }, { name: "Kleines Karussell", center: 18750, length: 90, angleDeg: 22 }],
      sectors: ["Hatzenbach\u2013Hocheichen", "Flugplatz\u2013Aremberg", "Fuchsr\xF6hre\u2013Adenauer Forst", "Breidscheid\u2013Exm\xFChle", "Kesselchen\u2013Klostertal", "Karussell\u2013Hohe Acht", "Eschbach\u2013Br\xFCnnchen", "Pflanzgarten\u2013Schwalbenschwanz", "D\xF6ttinger H\xF6he\u2013Tiergarten"]
    },
    {
      id: "24h",
      name: "N\xFCrburgring 24h Gesamtkurs",
      shortName: "24h Gesamtkurs",
      country: "DE",
      location: "N\xFCrburg, Germany",
      aliases: ["nurburgring_24h"],
      osmQueryName: "N\xFCrburgring 24h Gesamtkurs",
      source: "existing",
      artifactDirectory: "24h",
      osmFileId: "24h",
      origin: { lat: 50.36399, lon: 6.96253 },
      startFinish: { lat: 50.3341, lon: 6.9426 },
      bbox: [50.3, 6.9, 50.39, 7.06],
      expectedLengthM: 25378,
      trackWidthM: 10,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 40,
      chunkTargetLengthM: 2e3,
      minChunkCount: 13,
      maxChunkCount: 13,
      biome: "forest_europe",
      racingDirection: 1,
      seed: 25200,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [{ name: "GP paddock", points: [[-1310, 3200], [-1130, 3200], [-1130, 3440], [-1310, 3440]] }],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["GP Sprint\u2013Nordanschluss", "Hatzenbach\u2013Aremberg", "Fuchsr\xF6hre\u2013Breidscheid", "Exm\xFChle\u2013Kesselchen", "Klostertal\u2013Karussell", "Hohe Acht\u2013Eschbach", "Br\xFCnnchen\u2013Pflanzgarten", "Sprungh\xFCgel\u2013Galgenkopf", "D\xF6ttinger H\xF6he\u2013GP Rejoin"]
    },
    {
      id: "gp_strecke",
      name: "N\xFCrburgring GP-Strecke",
      shortName: "GP-Strecke",
      country: "DE",
      location: "N\xFCrburg, Germany",
      aliases: ["gp"],
      osmQueryName: "N\xFCrburgring GP-Strecke",
      source: "existing",
      artifactDirectory: "gp",
      osmFileId: "gp",
      origin: { lat: 50.36399, lon: 6.96253 },
      startFinish: { lat: 50.335, lon: 6.946 },
      bbox: [50.327, 6.93, 50.345, 6.97],
      expectedLengthM: 5148,
      trackWidthM: 13,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 40,
      chunkTargetLengthM: 2e3,
      minChunkCount: 3,
      maxChunkCount: 3,
      biome: "forest_europe",
      racingDirection: 1,
      seed: 5105,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [{ name: "GP paddock", points: [[-1310, 3200], [-1130, 3200], [-1130, 3440], [-1310, 3440]] }],
      gravelIntervals: [{ side: "both", start: 480, end: 760 }, { side: "both", start: 1440, end: 1760 }, { side: "both", start: 3040, end: 3320 }],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["Mercedes-Arena\u2013Ford", "Dunlop\u2013Michelin", "NGK-Schikane"]
    },
    {
      id: "proving_ground",
      name: "High-Speed Proving Ground",
      shortName: "Proving Ground",
      country: "TEST",
      location: "Test Facility",
      aliases: [],
      osmQueryName: "",
      source: "procedural",
      artifactDirectory: "proving_ground",
      osmFileId: "proving_ground",
      origin: { lat: 0, lon: 0 },
      startFinish: { lat: 0, lon: 0 },
      bbox: [0, 0, 0, 0],
      expectedLengthM: 6e3,
      trackWidthM: 14,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 25,
      chunkTargetLengthM: 2e3,
      minChunkCount: 3,
      maxChunkCount: 3,
      biome: "forest_europe",
      racingDirection: 1,
      seed: 6e3,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: []
    },
    {
      id: "spa_francorchamps",
      name: "Circuit de Spa-Francorchamps",
      shortName: "Spa-Francorchamps",
      country: "BE",
      location: "Spa, Belgium",
      aliases: ["spa"],
      osmQueryName: "Circuit de Spa-Francorchamps",
      source: "osm",
      artifactDirectory: "spa_francorchamps",
      osmFileId: "spa_francorchamps",
      origin: { lat: 50.437, lon: 5.971 },
      startFinish: { lat: 50.4437, lon: 5.966 },
      bbox: [50.405, 5.92, 50.467, 6.02],
      expectedLengthM: 7004,
      trackWidthM: 12,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 10,
      chunkTargetLengthM: 2e3,
      minChunkCount: 4,
      maxChunkCount: 4,
      biome: "forest_europe",
      racingDirection: 1,
      startFinishHeadingDeg: 332,
      seed: 7004,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["La Source\u2013Les Combes", "Les Combes\u2013Stavelot", "Stavelot\u2013La Source"],
      sectorFractions: [0, 0.32610675, 0.73386959, 1]
    },
    {
      id: "monza",
      name: "Autodromo Nazionale Monza",
      shortName: "Monza",
      country: "IT",
      location: "Monza, Italy",
      aliases: ["autodromo_monza"],
      osmQueryName: "Autodromo Nazionale di Monza",
      source: "osm",
      artifactDirectory: "monza",
      osmFileId: "monza",
      origin: { lat: 45.615, lon: 9.281 },
      startFinish: { lat: 45.61896, lon: 9.28117 },
      bbox: [45.59, 9.23, 45.64, 9.34],
      expectedLengthM: 5793,
      trackWidthM: 12,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 12,
      chunkTargetLengthM: 2e3,
      minChunkCount: 3,
      maxChunkCount: 3,
      biome: "forest_europe",
      racingDirection: 1,
      startFinishHeadingDeg: 5,
      seed: 5793,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["Rettifilo\u2013Lesmo 1", "Lesmo\u2013Ascari", "Parabolica\u2013Rettifilo"],
      sectorFractions: [0, 0.34, 0.67, 1]
    },
    {
      id: "red_bull_ring",
      name: "Red Bull Ring",
      shortName: "Red Bull Ring",
      country: "AT",
      location: "Spielberg, Austria",
      aliases: ["spielberg", "a1_ring", "osterreichring"],
      osmQueryName: "Red Bull Ring",
      source: "osm",
      artifactDirectory: "red_bull_ring",
      osmFileId: "red_bull_ring",
      origin: { lat: 47.22, lon: 14.765 },
      startFinish: { lat: 47.21972, lon: 14.76472 },
      bbox: [47.205, 14.742, 47.235, 14.782],
      expectedLengthM: 4318,
      trackWidthM: 12.5,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 12,
      chunkTargetLengthM: 1600,
      minChunkCount: 3,
      maxChunkCount: 3,
      biome: "forest_europe",
      racingDirection: 1,
      startFinishHeadingDeg: 255,
      seed: 4318,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["Niki Lauda\u2013Remus", "Schlossgold\u2013W\xFCrth", "Rindt\u2013Finish"],
      sectorFractions: [0, 0.3, 0.68, 1]
    },
    {
      id: "le_mans",
      name: "Circuit de la Sarthe",
      shortName: "Le Mans",
      country: "FR",
      location: "Le Mans, France",
      aliases: ["circuit_de_la_sarthe"],
      osmQueryName: "Circuit des 24 Heures du Mans",
      source: "osm",
      artifactDirectory: "le_mans",
      osmFileId: "le_mans",
      origin: { lat: 47.956, lon: 0.224 },
      startFinish: { lat: 47.94987, lon: 0.20754 },
      bbox: [47.895, 0.18, 47.97, 0.26],
      expectedLengthM: 13626,
      trackWidthM: 12,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 14,
      chunkTargetLengthM: 2e3,
      minChunkCount: 7,
      maxChunkCount: 7,
      biome: "forest_europe",
      racingDirection: 1,
      startFinishHeadingDeg: 358,
      seed: 13626,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["Dunlop\u2013Mulsanne", "Mulsanne\u2013Arnage", "Porsche Curves\u2013Finish"],
      sectorFractions: [0, 0.29, 0.67, 1]
    },
    {
      id: "imola",
      name: "Autodromo Enzo e Dino Ferrari",
      shortName: "Imola",
      country: "IT",
      location: "Imola, Italy",
      aliases: ["autodromo_imola"],
      osmQueryName: "Autodromo Enzo e Dino Ferrari",
      source: "osm",
      artifactDirectory: "imola",
      osmFileId: "imola",
      origin: { lat: 44.34, lon: 11.71 },
      startFinish: { lat: 44.34454, lon: 11.7139 },
      bbox: [44.32, 11.68, 44.36, 11.74],
      expectedLengthM: 4909,
      trackWidthM: 12,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 35,
      chunkTargetLengthM: 2e3,
      minChunkCount: 3,
      maxChunkCount: 3,
      biome: "forest_europe",
      racingDirection: -1,
      startFinishHeadingDeg: 266,
      seed: 4909,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["Tamburello\u2013Piratella", "Acque Minerali\u2013Variante Alta", "Rivazza\u2013Finish"],
      sectorFractions: [0, 0.33, 0.68, 1]
    },
    {
      id: "bathurst",
      name: "Mount Panorama Circuit",
      shortName: "Bathurst",
      country: "AU",
      location: "Bathurst, Australia",
      aliases: ["mount_panorama"],
      osmQueryName: "Mount Panorama Circuit",
      source: "osm",
      artifactDirectory: "bathurst",
      osmFileId: "bathurst",
      origin: { lat: -33.447, lon: 149.555 },
      startFinish: { lat: -33.43927, lon: 149.55824 },
      bbox: [-33.47, 149.54, -33.43, 149.57],
      expectedLengthM: 6213,
      trackWidthM: 12,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 10,
      chunkTargetLengthM: 2e3,
      minChunkCount: 4,
      maxChunkCount: 4,
      biome: "eucalyptus_au",
      racingDirection: -1,
      startFinishHeadingDeg: 282,
      seed: 6213,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["Hell Corner\u2013Skyline", "Esses\u2013Forrest's Elbow", "Conrod Straight\u2013Finish"],
      sectorFractions: [0, 0.34, 0.68, 1]
    },
    {
      id: "laguna_seca",
      name: "WeatherTech Raceway Laguna Seca",
      shortName: "Laguna Seca",
      country: "US",
      location: "Monterey, USA",
      aliases: ["laguna"],
      osmQueryName: "Laguna Seca Raceway",
      source: "osm",
      artifactDirectory: "laguna_seca",
      osmFileId: "laguna_seca",
      origin: { lat: 36.584, lon: -121.753 },
      startFinish: { lat: 36.58489, lon: -121.75751 },
      bbox: [36.57, -121.77, 36.6, -121.74],
      expectedLengthM: 3602,
      trackWidthM: 12,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 10,
      chunkTargetLengthM: 2e3,
      minChunkCount: 2,
      maxChunkCount: 2,
      biome: "california_hills",
      racingDirection: -1,
      startFinishHeadingDeg: 215,
      seed: 3602,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["Andretti\u2013Turn 5", "Rahal\u2013Corkscrew", "Rainey\u2013Turn 11"],
      sectorFractions: [0, 0.35, 0.69, 1]
    },
    {
      id: "silverstone",
      name: "Silverstone Circuit",
      shortName: "Silverstone",
      country: "GB",
      location: "Silverstone, UK",
      aliases: [],
      osmQueryName: "Silverstone Circuit",
      source: "osm",
      artifactDirectory: "silverstone",
      osmFileId: "silverstone",
      origin: { lat: 52.071, lon: -1.017 },
      startFinish: { lat: 52.06934, lon: -1.02215 },
      bbox: [52.05, -1.04, 52.09, -0.99],
      expectedLengthM: 5891,
      trackWidthM: 12,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 35,
      chunkTargetLengthM: 2e3,
      minChunkCount: 3,
      maxChunkCount: 3,
      biome: "airfield_flat",
      racingDirection: 1,
      startFinishHeadingDeg: 42,
      seed: 5891,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["Abbey\u2013Wellington", "Copse\u2013Maggotts", "Stowe\u2013Club"],
      sectorFractions: [0, 0.31, 0.67, 1]
    },
    {
      id: "barcelona",
      name: "Circuit de Barcelona-Catalunya",
      shortName: "Barcelona",
      country: "ES",
      location: "Montmel\xF3, Spain",
      aliases: ["catalunya"],
      osmQueryName: "Circuit de Barcelona-Catalunya",
      source: "osm",
      artifactDirectory: "barcelona",
      osmFileId: "barcelona",
      origin: { lat: 41.57, lon: 2.258 },
      startFinish: { lat: 41.57002, lon: 2.26121 },
      bbox: [41.55, 2.23, 41.59, 2.28],
      expectedLengthM: 4675,
      trackWidthM: 12,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 35,
      chunkTargetLengthM: 2e3,
      minChunkCount: 3,
      maxChunkCount: 3,
      biome: "tarmac_runoff_modern",
      racingDirection: 1,
      startFinishHeadingDeg: 212,
      seed: 4675,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["Elf\u2013Turn 5", "Wurth\u2013Campsa", "La Caixa\u2013New Holland"],
      sectorFractions: [0, 0.31, 0.67, 1]
    },
    {
      id: "paul_ricard",
      name: "Circuit Paul Ricard",
      shortName: "Paul Ricard",
      country: "FR",
      location: "Le Castellet, France",
      aliases: ["castellet"],
      osmQueryName: "Circuit Paul Ricard",
      source: "osm",
      artifactDirectory: "paul_ricard",
      osmFileId: "paul_ricard",
      origin: { lat: 43.251, lon: 5.791 },
      startFinish: { lat: 43.25129, lon: 5.79288 },
      bbox: [43.23, 5.76, 43.27, 5.82],
      expectedLengthM: 5771,
      trackWidthM: 12,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 35,
      chunkTargetLengthM: 2e3,
      minChunkCount: 3,
      maxChunkCount: 3,
      biome: "tarmac_runoff_modern",
      racingDirection: 1,
      startFinishHeadingDeg: 302,
      seed: 5771,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["Verrerie\u2013Mistral", "Mistral\u2013Signes", "Beausset\u2013Pont"],
      sectorFractions: [0, 0.33, 0.66, 1]
    },
    {
      id: "brands_hatch",
      name: "Brands Hatch",
      shortName: "Brands Hatch",
      country: "GB",
      location: "Kent, UK",
      aliases: ["brands"],
      osmQueryName: "Brands Hatch Circuit",
      source: "osm",
      artifactDirectory: "brands_hatch",
      osmFileId: "brands_hatch",
      origin: { lat: 51.356, lon: 0.263 },
      startFinish: { lat: 51.3598, lon: 0.2595 },
      bbox: [51.34, 0.24, 51.37, 0.28],
      expectedLengthM: 3908,
      trackWidthM: 11,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 10,
      chunkTargetLengthM: 2e3,
      minChunkCount: 2,
      maxChunkCount: 2,
      biome: "forest_europe",
      racingDirection: 1,
      startFinishHeadingDeg: 68,
      seed: 3908,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["Paddock\u2013Druids", "Hawthorn\u2013Westfield", "Sheene\u2013Clearways"],
      sectorFractions: [0, 0.34, 0.68, 1]
    },
    {
      id: "watkins_glen",
      name: "Watkins Glen International",
      shortName: "Watkins Glen",
      country: "US",
      location: "New York, USA",
      aliases: ["watkins"],
      osmQueryName: "Watkins Glen International",
      source: "osm",
      artifactDirectory: "watkins_glen",
      osmFileId: "watkins_glen",
      origin: { lat: 42.336, lon: -76.927 },
      startFinish: { lat: 42.3418, lon: -76.9276 },
      bbox: [42.32, -76.95, 42.35, -76.91],
      expectedLengthM: 5470,
      trackWidthM: 12,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 35,
      chunkTargetLengthM: 2e3,
      minChunkCount: 3,
      maxChunkCount: 3,
      biome: "pine_us",
      racingDirection: 1,
      startFinishHeadingDeg: 5,
      seed: 5470,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["Turn 1\u2013Inner Loop", "Outer Loop\u2013Chute", "Boot\u2013Front Straight"],
      sectorFractions: [0, 0.34, 0.69, 1]
    },
    {
      id: "road_america",
      name: "Road America",
      shortName: "Road America",
      country: "US",
      location: "Wisconsin, USA",
      aliases: [],
      osmQueryName: "Road America",
      source: "osm",
      artifactDirectory: "road_america",
      osmFileId: "road_america",
      origin: { lat: 43.796, lon: -87.991 },
      startFinish: { lat: 43.7979, lon: -87.98963 },
      bbox: [43.78, -88.02, 43.81, -87.97],
      expectedLengthM: 6515,
      trackWidthM: 12,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 40,
      chunkTargetLengthM: 2e3,
      minChunkCount: 4,
      maxChunkCount: 4,
      biome: "pine_us",
      racingDirection: 1,
      startFinishHeadingDeg: 179,
      seed: 6515,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["Turn 1\u2013Moraine Sweep", "Hurry Downs\u2013Kink", "Canada Corner\u2013Finish"],
      sectorFractions: [0, 0.35, 0.7, 1]
    },
    {
      id: "road_atlanta",
      name: "Michelin Raceway Road Atlanta",
      shortName: "Road Atlanta",
      country: "US",
      location: "Georgia, USA",
      aliases: [],
      osmQueryName: "Road Atlanta",
      source: "osm",
      artifactDirectory: "road_atlanta",
      osmFileId: "road_atlanta",
      origin: { lat: 34.146, lon: -83.817 },
      startFinish: { lat: 34.149, lon: -83.815 },
      bbox: [34.135, -83.835, 34.16, -83.8],
      expectedLengthM: 4088,
      trackWidthM: 12,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 10,
      chunkTargetLengthM: 2e3,
      minChunkCount: 3,
      maxChunkCount: 3,
      biome: "pine_us",
      racingDirection: 1,
      startFinishHeadingDeg: 122,
      seed: 4088,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["Turn 1\u2013Esses", "Turn 6\u2013Backstraight", "Turn 10\u2013Finish"],
      sectorFractions: [0, 0.33, 0.69, 1]
    },
    {
      id: "sebring",
      name: "Sebring International Raceway",
      shortName: "Sebring",
      country: "US",
      location: "Florida, USA",
      aliases: [],
      osmQueryName: "Sebring International Raceway",
      source: "osm",
      artifactDirectory: "sebring",
      osmFileId: "sebring",
      origin: { lat: 27.455, lon: -81.348 },
      startFinish: { lat: 27.45013, lon: -81.3501 },
      bbox: [27.43, -81.37, 27.48, -81.33],
      expectedLengthM: 6019,
      trackWidthM: 12,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 35,
      chunkTargetLengthM: 2e3,
      minChunkCount: 3,
      maxChunkCount: 3,
      biome: "airfield_flat",
      racingDirection: 1,
      startFinishHeadingDeg: 90,
      seed: 6019,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [{ start: 0, end: 420 }, { start: 4800, end: 5850 }],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["Turn 1\u2013Hairpin", "Fangio\u2013Tower", "Ullman\u2013Sunset Bend"],
      sectorFractions: [0, 0.34, 0.68, 1]
    },
    {
      id: "cota",
      name: "Circuit of the Americas",
      shortName: "COTA",
      country: "US",
      location: "Austin, USA",
      aliases: ["circuit_of_the_americas"],
      osmQueryName: "Circuit of the Americas",
      source: "osm",
      artifactDirectory: "cota",
      osmFileId: "cota",
      origin: { lat: 30.132, lon: -97.641 },
      startFinish: { lat: 30.13189, lon: -97.63983 },
      bbox: [30.11, -97.66, 30.15, -97.62],
      expectedLengthM: 5513,
      trackWidthM: 13,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 10,
      chunkTargetLengthM: 2e3,
      minChunkCount: 3,
      maxChunkCount: 3,
      biome: "tarmac_runoff_modern",
      racingDirection: -1,
      startFinishHeadingDeg: 128,
      seed: 5513,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["Big Red\u2013Esses", "Backstraight\u2013Turn 12", "Stadium\u2013Turn 20"],
      sectorFractions: [0, 0.34, 0.69, 1]
    },
    {
      id: "interlagos",
      name: "Aut\xF3dromo Jos\xE9 Carlos Pace",
      shortName: "Interlagos",
      country: "BR",
      location: "S\xE3o Paulo, Brazil",
      aliases: ["jose_carlos_pace"],
      osmQueryName: "Aut\xF3dromo Jos\xE9 Carlos Pace",
      source: "osm",
      artifactDirectory: "interlagos",
      osmFileId: "interlagos",
      origin: { lat: -23.701, lon: -46.697 },
      startFinish: { lat: -23.70375, lon: -46.69998 },
      bbox: [-23.72, -46.71, -23.68, -46.68],
      expectedLengthM: 4309,
      trackWidthM: 12,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 10,
      chunkTargetLengthM: 2e3,
      minChunkCount: 3,
      maxChunkCount: 3,
      biome: "tarmac_runoff_modern",
      racingDirection: -1,
      startFinishHeadingDeg: 165,
      seed: 4309,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["Senna S\u2013Descida do Lago", "Ferradura\u2013Pinheirinho", "Jun\xE7\xE3o\u2013Subida dos Boxes"],
      sectorFractions: [0, 0.3, 0.72, 1]
    },
    {
      id: "fuji",
      name: "Fuji Speedway",
      shortName: "Fuji Speedway",
      country: "JP",
      location: "Oyama, Japan",
      aliases: [],
      osmQueryName: "Fuji Speedway",
      source: "osm",
      artifactDirectory: "fuji",
      osmFileId: "fuji",
      origin: { lat: 35.368, lon: 138.927 },
      startFinish: { lat: 35.372656, lon: 138.927806 },
      bbox: [35.35, 138.9, 35.39, 138.95],
      expectedLengthM: 4563,
      trackWidthM: 12,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 10,
      chunkTargetLengthM: 2e3,
      minChunkCount: 3,
      maxChunkCount: 3,
      biome: "forest_europe",
      racingDirection: 1,
      startFinishHeadingDeg: 51,
      seed: 4563,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["TGR\u2013Coca-Cola", "100R\u2013Hairpin", "Dunlop\u2013Panasonic"],
      sectorFractions: [0, 0.32, 0.66, 1]
    },
    {
      id: "bahrain",
      name: "Bahrain International Circuit",
      shortName: "Bahrain",
      country: "BH",
      location: "Sakhir, Bahrain",
      aliases: ["sakhir"],
      osmQueryName: "Bahrain International Circuit",
      source: "osm",
      artifactDirectory: "bahrain",
      osmFileId: "bahrain",
      origin: { lat: 26.032, lon: 50.51 },
      startFinish: { lat: 26.0295, lon: 50.51049 },
      bbox: [26.01, 50.48, 26.05, 50.54],
      expectedLengthM: 5412,
      trackWidthM: 13,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 35,
      chunkTargetLengthM: 2e3,
      minChunkCount: 3,
      maxChunkCount: 3,
      biome: "desert_middle_east",
      racingDirection: 1,
      startFinishHeadingDeg: 3,
      seed: 5412,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["Turn 1\u2013Turn 5", "Turn 6\u2013Turn 10", "Turn 11\u2013Main Straight"],
      sectorFractions: [0, 0.31, 0.68, 1]
    },
    {
      id: "lusail",
      name: "Lusail International Circuit",
      shortName: "Lusail",
      country: "QA",
      location: "Lusail, Qatar",
      aliases: ["losail"],
      osmQueryName: "Lusail International Circuit",
      source: "osm",
      artifactDirectory: "lusail",
      osmFileId: "lusail",
      origin: { lat: 25.49, lon: 51.454 },
      startFinish: { lat: 25.49089, lon: 51.44875 },
      bbox: [25.47, 51.43, 25.51, 51.48],
      expectedLengthM: 5419,
      trackWidthM: 12,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 35,
      chunkTargetLengthM: 2e3,
      minChunkCount: 3,
      maxChunkCount: 3,
      biome: "desert_middle_east",
      racingDirection: 1,
      startFinishHeadingDeg: 330,
      seed: 5419,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["Turn 1\u2013Turn 6", "Turn 7\u2013Turn 12", "Triple Right\u2013Finish"],
      sectorFractions: [0, 0.33, 0.68, 1]
    },
    {
      id: "yas_marina",
      name: "Yas Marina Circuit",
      shortName: "Yas Marina",
      country: "AE",
      location: "Abu Dhabi, UAE",
      aliases: ["yas"],
      osmQueryName: "Yas Marina Circuit",
      source: "osm",
      artifactDirectory: "yas_marina",
      osmFileId: "yas_marina",
      origin: { lat: 24.467, lon: 54.603 },
      startFinish: { lat: 24.47238, lon: 54.60726 },
      bbox: [24.44, 54.58, 24.49, 54.63],
      expectedLengthM: 5281,
      trackWidthM: 13,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 35,
      chunkTargetLengthM: 2e3,
      minChunkCount: 3,
      maxChunkCount: 3,
      biome: "desert_middle_east",
      racingDirection: -1,
      startFinishHeadingDeg: 296,
      seed: 5281,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["Turn 1\u2013Hairpin", "Backstraight\u2013Marina", "W Hotel\u2013Finish"],
      sectorFractions: [0, 0.31, 0.67, 1]
    },
    {
      id: "daytona",
      name: "Daytona International Speedway",
      shortName: "Daytona",
      country: "US",
      location: "Florida, USA",
      aliases: [],
      osmQueryName: "Daytona International Speedway",
      source: "osm",
      artifactDirectory: "daytona",
      osmFileId: "daytona",
      origin: { lat: 29.185, lon: -81.07 },
      startFinish: { lat: 29.1891, lon: -81.07072 },
      bbox: [29.17, -81.09, 29.2, -81.05],
      expectedLengthM: 5729,
      trackWidthM: 12,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 14,
      chunkTargetLengthM: 2e3,
      minChunkCount: 3,
      maxChunkCount: 3,
      biome: "pine_us",
      racingDirection: -1,
      startFinishHeadingDeg: 230,
      seed: 5729,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [{ name: "Tri-Oval", center: 350, length: 520, angleDeg: 16 }, { name: "NASCAR Turn 1\u20132", center: 3050, length: 820, angleDeg: 25 }, { name: "NASCAR Turn 3\u20134", center: 4960, length: 780, angleDeg: 25 }],
      sectors: ["Tri-Oval\u2013Infield", "West Banking\u2013Bus Stop", "East Banking\u2013Finish"],
      sectorFractions: [0, 0.34, 0.68, 1]
    },
    {
      id: "suzuka",
      name: "Suzuka International Racing Course",
      shortName: "Suzuka",
      country: "JP",
      location: "Suzuka, Japan",
      aliases: [],
      osmQueryName: "Suzuka International Racing Course",
      source: "osm",
      artifactDirectory: "suzuka",
      osmFileId: "suzuka",
      origin: { lat: 34.843, lon: 136.541 },
      startFinish: { lat: 34.84545, lon: 136.53815 },
      bbox: [34.82, 136.51, 34.87, 136.57],
      expectedLengthM: 5807,
      trackWidthM: 12,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 10,
      chunkTargetLengthM: 2e3,
      minChunkCount: 3,
      maxChunkCount: 3,
      biome: "forest_europe",
      racingDirection: 1,
      startFinishHeadingDeg: 135,
      seed: 5807,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 3.8,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["Turn 1\u2013Degner", "Hairpin\u2013Spoon", "130R\u2013Casio Triangle"],
      sectorFractions: [0, 0.36, 0.71, 1]
    },
    {
      id: "monaco",
      name: "Circuit de Monaco",
      shortName: "Monaco",
      country: "MC",
      location: "Monte Carlo, Monaco",
      aliases: [],
      osmQueryName: "Circuit de Monaco",
      source: "osm",
      artifactDirectory: "monaco",
      osmFileId: "monaco",
      origin: { lat: 43.734, lon: 7.42 },
      startFinish: { lat: 43.73503, lon: 7.42127 },
      bbox: [43.72, 7.41, 43.75, 7.44],
      expectedLengthM: 3337,
      trackWidthM: 10,
      sampleStepM: 5,
      elevationSmoothingSigmaM: 10,
      chunkTargetLengthM: 2e3,
      minChunkCount: 2,
      maxChunkCount: 2,
      biome: "harbor_street",
      racingDirection: 1,
      startFinishHeadingDeg: 19,
      seed: 3337,
      verticalSeparationM: 4,
      urbanBarrierOffsetM: 1.5,
      pitExclusionPolygons: [],
      gravelIntervals: [],
      concreteIntervals: [],
      graffitiIntervals: [],
      bankedSegments: [],
      sectors: ["Sainte D\xE9vote\u2013Massenet", "Fairmont\u2013Tunnel", "Swimming Pool\u2013Rascasse"],
      sectorFractions: [0, 0.32, 0.68, 1]
    }
  ]
};

// src/common/circuit-registry.ts
var CIRCUITS = circuits_default.circuits;
var DEFAULT_CIRCUIT_ID = circuits_default.defaultCircuit;
var circuitsById = new Map(CIRCUITS.map((circuit) => [circuit.id, circuit]));
function normalizeCircuitId(circuitId) {
  const normalized = circuitId.trim().toLowerCase();
  const direct = circuitsById.get(normalized);
  if (direct) return direct.id;
  const alias = CIRCUITS.find((circuit) => circuit.aliases.includes(normalized));
  return alias?.id ?? DEFAULT_CIRCUIT_ID;
}
function getCircuitDefinition(circuitId) {
  return circuitsById.get(normalizeCircuitId(circuitId)) ?? CIRCUITS[0];
}

// src/common/track-sectors.ts
var SECTOR_LAYOUT_VERSION = 2;
var NORDSCHLEIFE_LAYOUT = {
  totalLengthM: 20832,
  sectors: [
    { name: "Hatzenbach\u2013Hocheichen", startDistanceM: 0, endDistanceM: 2373.8 },
    { name: "Flugplatz\u2013Aremberg", startDistanceM: 2373.8, endDistanceM: 5135.8 },
    { name: "Fuchsr\xF6hre\u2013Adenauer Forst", startDistanceM: 5135.8, endDistanceM: 7738.6 },
    { name: "Breidscheid\u2013Exm\xFChle", startDistanceM: 7738.6, endDistanceM: 10147.5 },
    { name: "Kesselchen\u2013Klostertal", startDistanceM: 10147.5, endDistanceM: 12096.3 },
    { name: "Karussell\u2013Hohe Acht", startDistanceM: 12096.3, endDistanceM: 13430.8 },
    { name: "Eschbach\u2013Br\xFCnnchen", startDistanceM: 13430.8, endDistanceM: 14948.5 },
    { name: "Pflanzgarten\u2013Schwalbenschwanz", startDistanceM: 14948.5, endDistanceM: 18531 },
    { name: "D\xF6ttinger H\xF6he\u2013Tiergarten", startDistanceM: 18531, endDistanceM: 20832 }
  ]
};
var GESAMTKURS_24H_LAYOUT = {
  totalLengthM: 25378,
  sectors: [
    { name: "GP Sprint\u2013Nordanschluss", startDistanceM: 0, endDistanceM: 4243 },
    { name: "Hatzenbach\u2013Aremberg", startDistanceM: 4243, endDistanceM: 8078.4 },
    { name: "Fuchsr\xF6hre\u2013Breidscheid", startDistanceM: 8078.4, endDistanceM: 11930.6 },
    { name: "Exm\xFChle\u2013Kesselchen", startDistanceM: 11930.6, endDistanceM: 14342.1 },
    { name: "Klostertal\u2013Karussell", startDistanceM: 14342.1, endDistanceM: 16292.9 },
    { name: "Hohe Acht\u2013Eschbach", startDistanceM: 16292.9, endDistanceM: 18062 },
    { name: "Br\xFCnnchen\u2013Pflanzgarten", startDistanceM: 18062, endDistanceM: 19953.4 },
    { name: "Sprungh\xFCgel\u2013Galgenkopf", startDistanceM: 19953.4, endDistanceM: 22734.5 },
    { name: "D\xF6ttinger H\xF6he\u2013GP Rejoin", startDistanceM: 22734.5, endDistanceM: 25378 }
  ]
};
var GP_STRECKE_LAYOUT = {
  totalLengthM: 5148,
  sectors: [
    { name: "Mercedes-Arena\u2013Ford", startDistanceM: 0, endDistanceM: 2382.5 },
    { name: "Dunlop\u2013Michelin", startDistanceM: 2382.5, endDistanceM: 4565.7 },
    { name: "NGK-Schikane", startDistanceM: 4565.7, endDistanceM: 5148 }
  ]
};
var PROVING_GROUND_LAYOUT = {
  totalLengthM: 6e3,
  sectors: []
};
var TRACK_SECTOR_LAYOUTS = {
  ["nordschleife" /* NORDSCHLEIFE */]: NORDSCHLEIFE_LAYOUT,
  ["24h" /* NURBURGRING_24H */]: GESAMTKURS_24H_LAYOUT,
  ["gp_strecke" /* GP_STRECKE */]: GP_STRECKE_LAYOUT,
  ["proving_ground" /* PROVING_GROUND */]: PROVING_GROUND_LAYOUT
};
function normalizeTrackMode(trackMode) {
  return normalizeCircuitId(trackMode);
}
function getRegisteredSectorLayout(circuitId) {
  const circuit = getCircuitDefinition(circuitId);
  const totalLengthM = circuit.expectedLengthM;
  const fractions = circuit.sectorFractions && circuit.sectorFractions.length === circuit.sectors.length + 1 ? circuit.sectorFractions : null;
  const sectors = circuit.sectors.map((name, index) => ({
    name,
    startDistanceM: totalLengthM * (fractions ? fractions[index] : index / circuit.sectors.length),
    endDistanceM: totalLengthM * (fractions ? fractions[index + 1] : (index + 1) / circuit.sectors.length)
  }));
  return { totalLengthM, sectors };
}
function getTrackSectorLayout(trackMode) {
  const mode = normalizeTrackMode(trackMode);
  return TRACK_SECTOR_LAYOUTS[mode] ?? getRegisteredSectorLayout(mode);
}
var REGISTERED_CIRCUIT_IDS = CIRCUITS.map((circuit) => circuit.id);
function getTrackSectorCount(trackMode) {
  return getTrackSectorLayout(trackMode).sectors.length;
}

// src/common/auth/driver-types.ts
var CANONICAL_CIRCUIT_LENGTH_KM = {
  nordschleife: 20.832,
  "24h": 25.378,
  gp_strecke: 5.148,
  proving_ground: 6
};
function getCircuitLengthKm(circuitId) {
  const key = (circuitId || "").trim().toLowerCase();
  if (key in CANONICAL_CIRCUIT_LENGTH_KM) {
    return CANONICAL_CIRCUIT_LENGTH_KM[key];
  }
  const def = getCircuitDefinition(key);
  return def && def.expectedLengthM > 0 ? def.expectedLengthM / 1e3 : 0;
}
function computeLapAverageSpeedKmh(circuitId, lapTimeMs) {
  if (!Number.isFinite(lapTimeMs) || lapTimeMs <= 0) return null;
  const lengthKm = getCircuitLengthKm(circuitId);
  if (lengthKm <= 0) return null;
  return lengthKm * 36e5 / lapTimeMs;
}
function normalizeLeaderboardClassBucket(vehicleClass) {
  const clean = (vehicleClass || "GT3").trim();
  const key = clean.toLowerCase();
  if (key === "gt3" || key === "gte" || key === "lmgt3" || key === "gtd" || key === "gtd pro" || key === "gtd_pro") {
    return "GT3";
  }
  if (key === "hypercar" || key === "gtp" || key === "lmdh" || key === "lmh") {
    return "Hypercar";
  }
  if (key === "formula 1" || key === "f1" || key === "formula1") {
    return "Formula 1";
  }
  if (key === "lmp2") return "LMP2";
  if (key === "lmp3") return "LMP3";
  if (key === "gt2" || key === "sp11") return "GT2";
  if (key === "cup" || key === "cup 2" || key === "cup 3" || key === "cup 5" || key === "sp8t") return "Cup";
  if (key === "sp-x" || key === "spx") return "SP-X";
  if (key === "gt4" || key === "sp10") return "GT4";
  if (key === "tcr") return "TCR";
  if (key === "sp3t" || key === "sp2t" || key === "h2") return "SP3T";
  if (key === "vt2" || key === "vt2-fwd" || key === "vt2-rwd" || key === "v3" || key === "v4" || key === "v5" || key === "v6") return "VT2";
  return clean || "GT3";
}
var MAX_STORED_GHOSTS_PER_CLASS = 20;
function compactGhostTrajectory(frames, maxFrames = 600) {
  if (!Array.isArray(frames) || frames.length === 0) return [];
  const round = (f) => ({
    timeMs: Math.round(f.timeMs),
    distanceM: Math.round(f.distanceM * 100) / 100,
    x: Math.round(f.x * 100) / 100,
    y: Math.round(f.y * 100) / 100,
    z: Math.round(f.z * 100) / 100,
    qx: Math.round(f.qx * 1e3) / 1e3,
    qy: Math.round(f.qy * 1e3) / 1e3,
    qz: Math.round(f.qz * 1e3) / 1e3,
    qw: Math.round(f.qw * 1e3) / 1e3,
    steerRad: Math.round(f.steerRad * 1e3) / 1e3
  });
  if (frames.length <= maxFrames) {
    return frames.map(round);
  }
  const keep = /* @__PURE__ */ new Set([0, frames.length - 1]);
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1];
    const b = frames[i];
    const jump = Math.hypot((b.x ?? 0) - (a.x ?? 0), (b.y ?? 0) - (a.y ?? 0), (b.z ?? 0) - (a.z ?? 0));
    if (jump > 15) {
      keep.add(i - 1);
      keep.add(i);
    }
  }
  if (keep.size < maxFrames) {
    const remainingBudget = maxFrames - keep.size;
    const step = (frames.length - 1) / Math.max(1, remainingBudget + 1);
    for (let k = 1; k <= remainingBudget; k++) {
      const idx = Math.min(frames.length - 1, Math.round(k * step));
      keep.add(idx);
      if (keep.size >= maxFrames) break;
    }
  }
  const sortedIndices = Array.from(keep).sort((a, b) => a - b);
  if (sortedIndices.length > maxFrames) {
    const capped = [sortedIndices[0]];
    const inner = sortedIndices.slice(1, -1);
    const innerBudget = Math.max(0, maxFrames - 2);
    const stride = inner.length / Math.max(1, innerBudget);
    for (let k = 0; k < innerBudget; k++) {
      capped.push(inner[Math.min(inner.length - 1, Math.floor(k * stride))]);
    }
    capped.push(sortedIndices[sortedIndices.length - 1]);
    return capped.map((i) => round(frames[i]));
  }
  return sortedIndices.map((i) => round(frames[i]));
}
function isAutoGeneratedGuestTag(driverTag) {
  const clean = (driverTag || "").trim().toUpperCase();
  return !clean || /^GUEST(?:$|[_-]?\d+)$/.test(clean);
}
function isDeveloperTag(tag, email) {
  const cleanTag = (tag || "").trim().toLowerCase();
  const cleanEmail = (email || "").trim().toLowerCase();
  if (cleanEmail === "hzguo117@gmail.com") return true;
  if (cleanTag === "le") {
    if (!cleanEmail || cleanEmail === "hzguo117@gmail.com" || cleanEmail.includes("antigravity") || cleanEmail.includes("motorsport.dev")) {
      return true;
    }
  }
  return cleanTag === "dev" || cleanTag === "admin";
}
var BASELINE_CIRCUIT_HOMOLOGATION = {
  nordschleife: {
    circuitId: "nordschleife",
    name: "N\xFCrburgring Nordschleife",
    minPlausibleLapTimeMs: 33e4,
    // 5:30.000 (below real 919 Evo 5:19; 911 RSR is ~6:40)
    maxPlausibleAverageSpeedKmh: 275,
    sectorCount: getTrackSectorCount("nordschleife" /* NORDSCHLEIFE */)
  },
  "24h": {
    circuitId: "24h",
    name: "N\xFCrburgring 24h Gesamtkurs",
    minPlausibleLapTimeMs: 44e4,
    // 7:20.000 (911 GT3/GTE is ~8:05)
    maxPlausibleAverageSpeedKmh: 260,
    sectorCount: getTrackSectorCount("24h" /* NURBURGRING_24H */)
  },
  gp_strecke: {
    circuitId: "gp_strecke",
    name: "N\xFCrburgring GP-Strecke",
    minPlausibleLapTimeMs: 85e3,
    // 1:25.000 (F1 is 1:28, GT3 is ~1:53)
    maxPlausibleAverageSpeedKmh: 250,
    sectorCount: getTrackSectorCount("gp_strecke" /* GP_STRECKE */)
  },
  proving_ground: {
    circuitId: "proving_ground",
    name: "High-Speed Proving Ground",
    minPlausibleLapTimeMs: 5e4,
    // 0:50.000
    maxPlausibleAverageSpeedKmh: 350,
    sectorCount: getTrackSectorCount("proving_ground" /* PROVING_GROUND */)
  }
};
var registeredHomologation = Object.fromEntries(
  CIRCUITS.filter((circuit) => !(circuit.id in BASELINE_CIRCUIT_HOMOLOGATION)).map((circuit) => {
    const maxSpeedKmh = circuit.id === "monaco" ? 220 : circuit.id === "proving_ground" ? 350 : 310;
    return [circuit.id, {
      circuitId: circuit.id,
      name: circuit.name,
      minPlausibleLapTimeMs: Math.round(circuit.expectedLengthM / (maxSpeedKmh * 0.95) * 3600),
      maxPlausibleAverageSpeedKmh: maxSpeedKmh,
      sectorCount: getTrackSectorCount(circuit.id)
    }];
  })
);
var CIRCUIT_HOMOLOGATION = {
  ...BASELINE_CIRCUIT_HOMOLOGATION,
  ...registeredHomologation
};

// src/common/auth/moderation.ts
var DEVELOPER_EMAIL = "hzguo117@gmail.com";
var DEVELOPER_TAG = "le";
var DEFAULT_AUTHORIZED_SHORT_TAGS = /* @__PURE__ */ new Set([
  "le"
]);
var BANNED_PATTERNS = [
  // Racist slurs and hate speech
  /n+[i1!l|]+g+[e3a4r]+/i,
  /n+[i1!l|]+g+[a4]+/i,
  /k+[i1!l|]+k+[e3]+/i,
  /c+h+[i1!l|]+n+k+/i,
  /s+p+[i1!l|]+c*k+/i,
  /w+[e3]+t+b+[a4]+c*k+/i,
  /g+[o0]+[o0]+k+/i,
  /c+[o0]+[o0]+n+/i,
  /j+[a4]+p+s?$/i,
  /z+[i1!l|]+p+p+e+r+h+e+a+d+/i,
  /k+l+[a4]+n+s+m+[a4]+n+/i,
  /\bkkk\b/i,
  /\b1488\b/i,
  /h+[i1!l|]+t+l+[e3]+r+/i,
  /n+[a4]+z+[i1!l|]+/i,
  /s+w+[a4]+s+t+[i1!l|]+k+[a4]+/i,
  /w+h+[i1!l|]+t+e+p+[o0]+w+[e3]+r+/i,
  /h+[e3]+[i1!l|]+l+h+[i1!l|]+t+l+[e3]+r+/i,
  // Homophobic & transphobic slurs
  /f+[a4]+g+[o0]+t+/i,
  /f+[a4]+g+s?$/i,
  /\bf+a+g+\b/i,
  /d+y+k+[e3]+/i,
  /t+r+[a4]+n+n+y+/i,
  /s+[o0]+d+[o0]+m+[i1!l|]+t+[e3]+/i,
  // Sexually explicit and severe obscenities
  /c+u+n+t+/i,
  /p+u+s+s+y+/i,
  /b+[i1!l|]+t+c+h+/i,
  /w+h+[o0]+r+[e3]+/i,
  /s+l+u+t+/i,
  /b+l+[o0]+w+j+[o0]+b+/i,
  /d+[i1!l|]+l+d+[o0]+/i,
  /p+[e3]+n+[i1!l|]+s+/i,
  /v+[a4]+g+[i1!l|]+n+[a4]+/i,
  /\bc+o+c+k+s?$/i,
  /c+[o0]+c+k+s+u+c+k+/i,
  /m+[o0]+t+h+[e3]+r+f+u+c+k+/i,
  /f+u+c+k+/i
];
function normalizeLeetspeak(input) {
  return input.toLowerCase().replace(/@/g, "a").replace(/4/g, "a").replace(/8/g, "b").replace(/3/g, "e").replace(/6/g, "g").replace(/9/g, "g").replace(/[1!|]/g, "i").replace(/0/g, "o").replace(/5|\$/g, "s").replace(/[7+]/g, "t").replace(/v/g, "u").replace(/[^a-z0-9]/g, "");
}
function isProfaneOrBanned(text) {
  if (!text) return { isBanned: false };
  const rawClean = text.trim().toLowerCase();
  const normalized = normalizeLeetspeak(text);
  for (const pattern of BANNED_PATTERNS) {
    if (pattern.test(rawClean) || pattern.test(normalized)) {
      return {
        isBanned: true,
        reason: "Contains prohibited, offensive, racist, homophobic, or inappropriate language."
      };
    }
  }
  return { isBanned: false };
}
function isDeveloperAccount(tag, email) {
  const cleanTag = (tag || "").trim().toLowerCase();
  const cleanEmail = (email || "").trim().toLowerCase();
  if (cleanEmail === DEVELOPER_EMAIL.toLowerCase()) {
    return true;
  }
  if (cleanTag === DEVELOPER_TAG) {
    if (!cleanEmail || cleanEmail === DEVELOPER_EMAIL.toLowerCase() || cleanEmail.includes("antigravity") || cleanEmail.includes("motorsport.dev")) {
      return true;
    }
  }
  return false;
}
function isShortTagAuthorized(tag, email, customWhitelist) {
  const cleanTag = (tag || "").trim().toLowerCase();
  if (cleanTag === DEVELOPER_TAG) {
    return isDeveloperAccount(cleanTag, email);
  }
  if (DEFAULT_AUTHORIZED_SHORT_TAGS.has(cleanTag)) {
    return true;
  }
  if (customWhitelist && customWhitelist.has(cleanTag)) {
    return true;
  }
  return false;
}
function validateDriverTag(tag, email, customWhitelist) {
  const rawTag = (tag || "").trim();
  const cleanTag = rawTag.toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  if (cleanTag.length < 2) {
    return { valid: false, message: "Driver tag must be at least 4 alphanumeric characters (minimum 4)." };
  }
  if (cleanTag.length > 16) {
    return { valid: false, message: "Driver tag cannot exceed 16 characters." };
  }
  const banCheck = isProfaneOrBanned(rawTag);
  if (banCheck.isBanned) {
    return { valid: false, message: banCheck.reason || "Driver tag contains inappropriate or offensive language." };
  }
  if (cleanTag.length < 4) {
    if (!isShortTagAuthorized(cleanTag, email, customWhitelist)) {
      return {
        valid: false,
        message: "Driver tag must be at least 4 characters long. 2-letter and 3-letter tags are reserved and require developer authorization."
      };
    }
  }
  return { valid: true };
}
function validateDisplayName(name) {
  const rawName = (name || "").trim();
  if (rawName.length < 2) {
    return { valid: false, message: "Display name must be at least 2 characters." };
  }
  if (rawName.length > 32) {
    return { valid: false, message: "Display name cannot exceed 32 characters." };
  }
  const banCheck = isProfaneOrBanned(rawName);
  if (banCheck.isBanned) {
    return { valid: false, message: banCheck.reason || "Display name contains inappropriate or offensive language." };
  }
  return { valid: true };
}

// src/common/vehicle-spec-builder.ts
function buildTorqueCurve(idleRpm, redlineRpm, peakTorqueNm, powerPS) {
  const peakPowerKw = powerPS * 0.7355;
  const redlineOmega = redlineRpm * 2 * Math.PI / 60;
  const redlineTorque = Math.min(peakTorqueNm * 0.94, Math.max(peakTorqueNm * 0.72, peakPowerKw * 1e3 / redlineOmega));
  const midRpm = Math.round(idleRpm + (redlineRpm - idleRpm) * 0.42);
  const peakRpm = Math.round(idleRpm + (redlineRpm - idleRpm) * 0.68);
  const highRpm = Math.round(idleRpm + (redlineRpm - idleRpm) * 0.88);
  const limiterRpm = redlineRpm + 250;
  return [
    [idleRpm, Math.round(peakTorqueNm * 0.56)],
    [midRpm, Math.round(peakTorqueNm * 0.86)],
    [peakRpm, Math.round(peakTorqueNm)],
    [highRpm, Math.round(peakTorqueNm * 0.95)],
    [redlineRpm, Math.round(redlineTorque)],
    [limiterRpm, Math.round(redlineTorque * 0.82)]
  ];
}
function stabilizeSpringAndDampers(requestedSpringNPerM, cornerMassKg) {
  const maxSafeSpring = Math.round(462 * cornerMassKg);
  const springNPerM = Math.max(12e3, Math.min(requestedSpringNPerM, maxSafeSpring));
  const critDamping = 2 * Math.sqrt(springNPerM * cornerMassKg);
  return {
    springNPerM,
    bumpNsPerM: Math.round(critDamping * 1.05),
    reboundNsPerM: Math.round(critDamping * 1.22),
    antiRollNmPerRad: Math.round(springNPerM * 0.72)
  };
}
function buildSpecVehicle(opts) {
  const rF = opts.tireRadiusFront ?? 0.342;
  const rR = opts.tireRadiusRear ?? 0.354;
  const wF = opts.tireWidthFront ?? 0.305;
  const wR = opts.tireWidthRear ?? 0.315;
  const isProto = opts.category === "prototype";
  const isGt4 = opts.class.includes("GT4");
  const grip = opts.tireGrip ?? (isProto ? 1.72 : isGt4 ? 1.5 : 1.78);
  const rearLatGrip = isProto ? grip * 1.08 : isGt4 ? 1.56 : grip * 1.04;
  const frontLongGrip = isProto ? grip * 1.02 : isGt4 ? 1.45 : grip * 0.96;
  const rearLongGrip = isProto ? grip * 1.08 : isGt4 ? 1.45 : grip * 0.98;
  const latB = isProto ? 14 : 12.5;
  const latC = isProto ? 1.88 : 1.85;
  const longB = isProto ? 15 : 14.5;
  const longC = isProto ? 1.68 : 1.65;
  const reqSpringF = opts.springFront ?? (isProto ? 145e3 : 122e3);
  const reqSpringR = opts.springRear ?? (isProto ? 165e3 : 14e4);
  const frontCornerMass = opts.weightKg * opts.frontWeightFraction * 0.5;
  const rearCornerMass = opts.weightKg * (1 - opts.frontWeightFraction) * 0.5;
  const frontSusp = stabilizeSpringAndDampers(reqSpringF, frontCornerMass);
  const rearSusp = stabilizeSpringAndDampers(reqSpringR, rearCornerMass);
  const travelM = Math.max(0.088, opts.travelM ?? 0.092);
  const idleRpm = opts.idleRpm ?? (isProto ? 2400 : 1800);
  const avgR = (rF + rR) * 0.5;
  const modelOffset = opts.modelOffset ?? [0, Number(-(avgR + 0.04).toFixed(3)), 0];
  const inertiaScale = opts.weightKg / 1242;
  return {
    id: opts.id,
    name: opts.name,
    class: opts.class,
    category: opts.category,
    trim: "race",
    year: opts.year,
    description: opts.description,
    modelPath: `/assets/cars/${opts.id}/model.glb`,
    modelOffset,
    wrapBounds: opts.wrapBounds ?? {
      zMin: -2.4,
      zMax: 2.4,
      yMin: 0.12,
      yMax: 1.22,
      xMin: -0.98,
      xMax: 0.98,
      frontBumperZ: 1.75,
      frontBumperYMax: 0.7
    },
    cockpitType: opts.cockpitType,
    cockpitEyeOffset: opts.cockpitEyeOffset,
    audioProfile: opts.audio,
    specs: {
      engine: opts.engineLabel,
      powerPS: opts.powerPS,
      torqueNm: opts.torqueNm,
      weightKg: opts.weightKg,
      topSpeedKmh: opts.topSpeedKmh
    },
    chassis: {
      massKg: opts.weightKg,
      cgHeightM: opts.category === "prototype" ? 0.34 : 0.41,
      frontWeightFraction: opts.frontWeightFraction,
      wheelbaseM: opts.wheelbaseM,
      trackFrontM: opts.trackFrontM,
      trackRearM: opts.trackRearM,
      inertiaTensor: [
        Math.round(1650 * inertiaScale),
        Math.round(420 * inertiaScale),
        Math.round(1850 * inertiaScale)
      ]
    },
    suspension: {
      front: {
        springNPerM: frontSusp.springNPerM,
        bumpNsPerM: frontSusp.bumpNsPerM,
        reboundNsPerM: frontSusp.reboundNsPerM,
        travelM,
        antiRollNmPerRad: frontSusp.antiRollNmPerRad
      },
      rear: {
        springNPerM: rearSusp.springNPerM,
        bumpNsPerM: rearSusp.bumpNsPerM,
        reboundNsPerM: rearSusp.reboundNsPerM,
        travelM,
        antiRollNmPerRad: rearSusp.antiRollNmPerRad
      }
    },
    tires: {
      compound: "slick_medium",
      front: {
        radiusM: rF,
        widthM: wF,
        pacejkaLat: { B: latB, C: latC, D: grip, E: 0.95 },
        pacejkaLong: { B: longB, C: longC, D: frontLongGrip, E: 0.95 }
      },
      rear: {
        radiusM: rR,
        widthM: wR,
        pacejkaLat: { B: latB, C: latC, D: rearLatGrip, E: 0.95 },
        pacejkaLong: { B: longB, C: longC, D: rearLongGrip, E: 0.95 }
      }
    },
    steering: {
      maxWheelAngleDeg: isProto ? 20.5 : isGt4 ? 34 : 32,
      maxRateDegPerS: isGt4 ? 480 : 440,
      highSpeedLockFraction: isProto ? 0.36 : 0.42,
      speedSensitivityStartKmh: isProto ? 35 : isGt4 ? 85 : 80
    },
    engine: {
      type: opts.category === "prototype" && (opts.class === "Hypercar" || opts.class === "GTP" || Boolean(opts.ers)) ? "hybrid" : "ice",
      idleRpm,
      redlineRpm: opts.redlineRpm,
      limiterRpm: opts.redlineRpm + 250,
      inertiaKgM2: opts.category === "prototype" ? 0.085 : 0.115,
      engineBrakeNm: 80,
      regenBrakeNm: opts.ers ? 0 : opts.category === "prototype" && opts.class === "Hypercar" ? 240 : void 0,
      torqueCurve: buildTorqueCurve(idleRpm, opts.redlineRpm, opts.torqueNm, opts.powerPS)
    },
    ...opts.ers ? { ers: opts.ers } : {},
    transmission: {
      type: "sequential",
      auto: true,
      ratios: opts.gearRatios,
      reverse: -3.2,
      finalDrive: opts.finalDrive,
      shiftTimeS: 0.042,
      upshiftRpm: Math.round(opts.redlineRpm * 0.97),
      downshiftRpm: Math.round(opts.redlineRpm * 0.68)
    },
    brakes: {
      maxTorqueNm: isProto ? 7400 : 6800,
      frontBias: isProto ? 0.585 : isGt4 ? opts.frontWeightFraction >= 0.49 ? 0.55 : 0.52 : 0.54,
      padFrictionCoeff: isProto ? 0.54 : 0.49,
      initialTempC: 190
    },
    aero: {
      dragCdA: opts.dragCdA,
      downforceClA: opts.downforceClA,
      aeroBalanceFront: opts.aeroBalanceFront
    },
    assists: {
      tractionControl: opts.tractionControl,
      abs: opts.abs,
      stability: isProto ? 0.44 : isGt4 ? 0.45 : 0.38,
      counterSteer: isProto || isGt4 ? 0.3 : 0.28,
      throttleRampS: isProto ? 0.1 : 0.06,
      brakeRampS: isProto ? 0.08 : 0.05
    }
  };
}

// src/vehicles/redbull-rb22/rb22-profile.ts
var RB22_VEHICLE_ID = "redbull_rb22_2026";
var RB22_WRAP_BOUNDS = {
  zMin: -2.46,
  zMax: 2.94,
  yMin: 0.03,
  yMax: 1.18,
  xMin: -0.96,
  xMax: 0.96,
  frontBumperZ: 2.25,
  frontBumperYMax: 0.45
};
var RB22_CAMERA_OFFSETS = {
  cockpitEye: [0, 0.39, 0.36],
  tcamEye: [0, 0.78, -0.03],
  tcamLookPitchOffset: -2.2,
  steeringWheelPos: [0, 0.24, 0.84]
};
var REDBULL_RB22_2026 = {
  id: RB22_VEHICLE_ID,
  name: "Oracle Red Bull Racing RB22",
  class: "Formula 1",
  category: "f1",
  trim: "race",
  year: 2026,
  description: "2026 Oracle Red Bull Racing RB22 powered by Red Bull Ford 1.6L V6 Turbo-Hybrid (400 kW ICE + 350 kW MGU-K) with FIA X/Z-Mode Active Aero and Boost Overtake.",
  modelPath: "/assets/cars/redbull_rb22_2026/model.glb",
  modelOffset: [0, -0.41, 0.153],
  wrapBounds: RB22_WRAP_BOUNDS,
  cockpitType: "f1",
  cockpitEyeOffset: RB22_CAMERA_OFFSETS.cockpitEye,
  audioProfile: {
    architecture: "v6turbo",
    baseFreqHz: 255,
    cylinders: 6,
    turboBoost: 1.85,
    redlineRpm: 15e3
  },
  specs: {
    engine: "1.6L Red Bull Ford V6 Turbo-Hybrid (400 kW ICE + 350 kW MGU-K)",
    powerPS: 1020,
    torqueNm: 680,
    weightKg: 768,
    topSpeedKmh: 340,
    topSpeedDrsKmh: 372
  },
  chassis: {
    massKg: 768,
    cgHeightM: 0.27,
    frontWeightFraction: 0.455,
    wheelbaseM: 3.402,
    trackFrontM: 1.55,
    trackRearM: 1.472,
    inertiaTensor: [980, 235, 1180]
  },
  suspension: {
    front: {
      springNPerM: 148e3,
      bumpNsPerM: 12800,
      reboundNsPerM: 15e3,
      travelM: 0.082,
      antiRollNmPerRad: 138e3
    },
    rear: {
      springNPerM: 168e3,
      bumpNsPerM: 14200,
      reboundNsPerM: 16600,
      travelM: 0.082,
      antiRollNmPerRad: 148e3
    }
  },
  tires: {
    compound: "slick_soft",
    front: {
      radiusM: 0.354,
      widthM: 0.28,
      pacejkaLat: { B: 15.8, C: 1.9, D: 2.18, E: 0.95 },
      pacejkaLong: { B: 16.5, C: 1.72, D: 2.2, E: 0.95 }
    },
    rear: {
      radiusM: 0.354,
      widthM: 0.375,
      pacejkaLat: { B: 15.8, C: 1.9, D: 2.34, E: 0.95 },
      pacejkaLong: { B: 16.5, C: 1.72, D: 2.34, E: 0.95 }
    }
  },
  steering: {
    maxWheelAngleDeg: 23,
    maxRateDegPerS: 480,
    highSpeedLockFraction: 0.44,
    speedSensitivityStartKmh: 60
  },
  engine: {
    type: "hybrid",
    idleRpm: 4200,
    redlineRpm: 15e3,
    limiterRpm: 15300,
    inertiaKgM2: 0.052,
    engineBrakeNm: 38,
    regenBrakeNm: 0,
    torqueCurve: [
      [4200, 225],
      [7e3, 325],
      [1e4, 385],
      [11500, 365],
      [13e3, 330],
      [14500, 295],
      [15300, 255]
    ]
  },
  transmission: {
    type: "sequential",
    auto: true,
    ratios: [3.18, 2.5, 2.02, 1.68, 1.44, 1.26, 1.13, 1.03],
    reverse: -3.45,
    finalDrive: 4.82,
    shiftTimeS: 0.015,
    upshiftRpm: 14600,
    downshiftRpm: 10200
  },
  brakes: {
    maxTorqueNm: 8600,
    frontBias: 0.595,
    padFrictionCoeff: 0.58,
    initialTempC: 360
  },
  aero: {
    dragCdA: 0.91,
    downforceClA: 5.15,
    aeroBalanceFront: 0.445,
    drs: {
      dragReduction: 0.44,
      downforceReduction: 0.44
    }
  },
  activeAero: {
    straightlineDragReduction: 0.44,
    straightlineDownforceReduction: 0.44,
    aeroBalanceDelta: -5e-3,
    minSpeedKmh: 80,
    maxSteerDeg: 3.2,
    maxLateralG: 1.85,
    openTimeS: 0.22,
    closeTimeS: 0.12
  },
  ers: {
    batteryCapacityMj: 4,
    maxLapHarvestMj: 8.5,
    maxDeployKw: 350,
    maxHarvestKw: 350,
    standardTaperStartKmh: 290,
    standardTaperEndKmh: 355,
    overtakeHoldKmh: 337,
    overtakeTaperEndKmh: 368,
    maxMgukWheelTorqueNm: 3800
  },
  assists: {
    tractionControl: 0,
    abs: false,
    stability: 0.42,
    counterSteer: 0.3,
    throttleRampS: 0.07,
    brakeRampS: 0.06
  }
};

// src/vehicles/porsche-963/p963-profile.ts
var P963_VEHICLE_ID = "porsche_963_lmdh";
var P963_WRAP_BOUNDS = {
  zMin: -2.42,
  zMax: 2.68,
  yMin: 0.06,
  yMax: 1.06,
  xMin: -1,
  xMax: 1,
  frontBumperZ: 2.12,
  frontBumperYMax: 0.56
};
var P963_CAMERA_OFFSETS = {
  cockpitEye: [0.16, 0.42, 0.34],
  tcamEye: [0, 0.82, -0.18],
  steeringWheelPos: [0.16, 0.3, 0.82]
};
var PORSCHE_963_LMDH = {
  id: P963_VEHICLE_ID,
  name: "Porsche 963 LMDh",
  class: "Hypercar",
  category: "prototype",
  trim: "race",
  year: 2025,
  description: "Porsche Penske Motorsport 963 LMDh powered by a 4.6L flat-plane twin-turbo V8 paired with the spec Bosch 50 kW rear-axle MGU-K hybrid system.",
  modelPath: "/assets/cars/porsche_963_lmdh/model.glb",
  modelOffset: [0, -0.41, 0],
  wrapBounds: P963_WRAP_BOUNDS,
  cockpitType: "prototype",
  cockpitEyeOffset: P963_CAMERA_OFFSETS.cockpitEye,
  audioProfile: {
    architecture: "v8turbo",
    baseFreqHz: 96,
    cylinders: 8,
    turboBoost: 1.55,
    redlineRpm: 8600
  },
  specs: {
    engine: "4.6L Twin-Turbo V8 + Bosch 50 kW Hybrid MGU-K",
    powerPS: 680,
    torqueNm: 635,
    weightKg: 1030,
    topSpeedKmh: 340,
    topSpeedDrsKmh: 340
  },
  chassis: {
    massKg: 1030,
    cgHeightM: 0.31,
    frontWeightFraction: 0.468,
    wheelbaseM: 3.148,
    trackFrontM: 1.62,
    trackRearM: 1.6,
    inertiaTensor: [1320, 340, 1540]
  },
  suspension: {
    front: {
      springNPerM: 112e3,
      bumpNsPerM: 13800,
      reboundNsPerM: 15800,
      travelM: 0.086,
      antiRollNmPerRad: 76e3
    },
    rear: {
      springNPerM: 138e3,
      bumpNsPerM: 15800,
      reboundNsPerM: 18200,
      travelM: 0.086,
      antiRollNmPerRad: 104e3
    }
  },
  tires: {
    compound: "slick_medium",
    front: {
      radiusM: 0.355,
      widthM: 0.31,
      pacejkaLat: { B: 14.4, C: 1.88, D: 1.84, E: 0.95 },
      pacejkaLong: { B: 15.2, C: 1.7, D: 1.82, E: 0.95 }
    },
    rear: {
      radiusM: 0.355,
      widthM: 0.34,
      pacejkaLat: { B: 14.4, C: 1.88, D: 1.83, E: 0.95 },
      pacejkaLong: { B: 15.2, C: 1.7, D: 1.8, E: 0.95 }
    }
  },
  steering: {
    maxWheelAngleDeg: 25,
    maxRateDegPerS: 440,
    highSpeedLockFraction: 0.4,
    speedSensitivityStartKmh: 72
  },
  engine: {
    type: "hybrid",
    idleRpm: 2200,
    redlineRpm: 8600,
    limiterRpm: 8850,
    inertiaKgM2: 0.082,
    engineBrakeNm: 62,
    regenBrakeNm: 0,
    torqueCurve: [
      [2200, 420],
      [3500, 515],
      [5e3, 575],
      [6500, 595],
      [7600, 565],
      [8400, 520],
      [8850, 460]
    ]
  },
  transmission: {
    type: "sequential",
    auto: true,
    ratios: [3.12, 2.38, 1.92, 1.59, 1.35, 1.17, 1],
    reverse: -3.25,
    finalDrive: 3.18,
    shiftTimeS: 0.026,
    upshiftRpm: 8350,
    downshiftRpm: 5850
  },
  brakes: {
    maxTorqueNm: 7600,
    frontBias: 0.545,
    padFrictionCoeff: 0.52,
    initialTempC: 300
  },
  aero: {
    dragCdA: 0.78,
    downforceClA: 3.78,
    aeroBalanceFront: 0.468
  },
  ers: {
    batteryCapacityMj: 4.86,
    maxLapHarvestMj: 9,
    maxDeployKw: 50,
    maxHarvestKw: 200,
    standardTaperStartKmh: 312,
    standardTaperEndKmh: 328,
    overtakeHoldKmh: 322,
    overtakeTaperEndKmh: 332,
    maxMgukWheelTorqueNm: 1150
  },
  assists: {
    tractionControl: 0.45,
    abs: false,
    stability: 0.32,
    counterSteer: 0.3,
    throttleRampS: 0.12,
    brakeRampS: 0.085
  }
};

// src/common/vehicle-registry.ts
var PORSCHE_WRAP_BOUNDS = {
  zMin: -2.36,
  zMax: 2.2,
  yMin: 0.15,
  yMax: 1.26,
  xMin: -0.95,
  xMax: 0.95,
  frontBumperZ: 1.68,
  frontBumperYMax: 0.75
};
var GT_VISUALS = {
  modelPath: "/assets/cars/porsche_992_rsr/model.glb",
  modelOffset: [0, -0.39, 0],
  wrapBounds: PORSCHE_WRAP_BOUNDS,
  cockpitType: "gt",
  cockpitEyeOffset: [0.31, 0.53, 0.08]
};
var PORSCHE_992_RSR = {
  id: "porsche_911_rsr_19_992",
  name: "Porsche 911 GT3 R (992)",
  class: "GT3",
  category: "gt",
  trim: "race",
  year: 2024,
  description: "4.2L naturally aspirated flat-six 992 GT3 R endurance racecar built for WEC, IMSA, and N\xFCrburgring 24h.",
  ...GT_VISUALS,
  audioProfile: { architecture: "flat6", baseFreqHz: 96, cylinders: 6, turboBoost: 1, redlineRpm: 9e3 },
  specs: {
    engine: "4.2L Naturally Aspirated Flat-6",
    powerPS: 515,
    torqueNm: 470,
    weightKg: 1242,
    topSpeedKmh: 298,
    topSpeedDrsKmh: 318
  },
  chassis: {
    massKg: 1242,
    cgHeightM: 0.4,
    frontWeightFraction: 0.43,
    wheelbaseM: 2.455,
    trackFrontM: 1.54,
    trackRearM: 1.54,
    inertiaTensor: [1650, 420, 1850]
  },
  suspension: {
    front: {
      springNPerM: 125e3,
      bumpNsPerM: 14e3,
      reboundNsPerM: 16e3,
      travelM: 0.095,
      antiRollNmPerRad: 95e3
    },
    rear: {
      springNPerM: 145e3,
      bumpNsPerM: 16e3,
      reboundNsPerM: 18e3,
      travelM: 0.095,
      antiRollNmPerRad: 105e3
    }
  },
  tires: {
    compound: "slick_medium",
    front: {
      radiusM: 0.342,
      widthM: 0.305,
      pacejkaLat: { B: 12.5, C: 1.85, D: 1.78, E: 0.95 },
      pacejkaLong: { B: 14.5, C: 1.65, D: 1.55, E: 0.95 }
    },
    rear: {
      radiusM: 0.354,
      widthM: 0.315,
      pacejkaLat: { B: 12.5, C: 1.85, D: 1.8, E: 0.95 },
      pacejkaLong: { B: 14.5, C: 1.65, D: 1.55, E: 0.95 }
    }
  },
  steering: {
    maxWheelAngleDeg: 34,
    maxRateDegPerS: 480,
    highSpeedLockFraction: 0.42,
    speedSensitivityStartKmh: 85
  },
  engine: {
    type: "ice",
    idleRpm: 2e3,
    redlineRpm: 9e3,
    limiterRpm: 9250,
    inertiaKgM2: 0.11,
    engineBrakeNm: 85,
    torqueCurve: [
      [2e3, 280],
      [3500, 360],
      [5500, 440],
      [7200, 470],
      [8200, 460],
      [9e3, 420],
      [9250, 370]
    ]
  },
  transmission: {
    type: "sequential",
    auto: true,
    ratios: [3.18, 2.25, 1.78, 1.48, 1.26, 1.1],
    reverse: -3.2,
    finalDrive: 3.44,
    shiftTimeS: 0.045,
    upshiftRpm: 8800,
    downshiftRpm: 6200
  },
  brakes: {
    maxTorqueNm: 6800,
    frontBias: 0.52,
    padFrictionCoeff: 0.48,
    initialTempC: 180
  },
  aero: {
    dragCdA: 0.88,
    downforceClA: 3.42,
    aeroBalanceFront: 0.45,
    drs: {
      dragReduction: 0.28,
      downforceReduction: 0.35
    }
  },
  assists: {
    tractionControl: 0.65,
    abs: true,
    stability: 0.45,
    counterSteer: 0.3,
    throttleRampS: 0.05,
    brakeRampS: 0.05
  }
};
function buildHypercarFromBenchmark(opts) {
  const base = PORSCHE_963_LMDH;
  const rpmScale = opts.redlineRpm / base.engine.redlineRpm;
  return {
    ...base,
    id: opts.id,
    name: opts.name,
    class: opts.class ?? "Hypercar",
    year: opts.year,
    description: opts.description,
    modelPath: `/assets/cars/${opts.id}/model.glb`,
    modelOffset: [0, -0.41, 0],
    cockpitEyeOffset: opts.cockpitEyeOffset,
    audioProfile: opts.audio,
    specs: {
      ...base.specs,
      engine: opts.engineLabel
    },
    chassis: {
      ...base.chassis,
      wheelbaseM: opts.wheelbaseM,
      trackFrontM: opts.trackFrontM,
      trackRearM: opts.trackRearM
    },
    engine: {
      ...base.engine,
      idleRpm: Math.round(base.engine.idleRpm * rpmScale),
      redlineRpm: opts.redlineRpm,
      limiterRpm: Math.round(base.engine.limiterRpm * rpmScale),
      torqueCurve: base.engine.torqueCurve.map(([rpm, tq]) => [
        Math.round(rpm * rpmScale),
        Math.round(tq / rpmScale)
      ])
    },
    transmission: {
      ...base.transmission,
      finalDrive: Number((base.transmission.finalDrive * rpmScale).toFixed(3)),
      upshiftRpm: Math.round(base.transmission.upshiftRpm * rpmScale),
      downshiftRpm: Math.round(base.transmission.downshiftRpm * rpmScale)
    }
  };
}
function buildGT3FromBenchmark(opts) {
  const base = PORSCHE_992_RSR;
  const rpmScale = opts.redlineRpm / base.engine.redlineRpm;
  return {
    ...base,
    id: opts.id,
    name: opts.name,
    year: opts.year,
    description: opts.description,
    modelPath: `/assets/cars/${opts.id}/model.glb`,
    modelOffset: [0, -0.388, 0],
    cockpitEyeOffset: opts.cockpitEyeOffset,
    audioProfile: opts.audio,
    specs: {
      ...base.specs,
      engine: opts.engineLabel
    },
    chassis: {
      ...base.chassis,
      frontWeightFraction: opts.isFrontEngine ? 0.48 : 0.44,
      wheelbaseM: opts.wheelbaseM,
      trackFrontM: opts.trackFrontM,
      trackRearM: opts.trackRearM
    },
    engine: {
      ...base.engine,
      idleRpm: Math.round(base.engine.idleRpm * rpmScale),
      redlineRpm: opts.redlineRpm,
      limiterRpm: Math.round(base.engine.limiterRpm * rpmScale),
      torqueCurve: base.engine.torqueCurve.map(([rpm, tq]) => [
        Math.round(rpm * rpmScale),
        Math.round(tq / rpmScale)
      ])
    },
    transmission: {
      ...base.transmission,
      finalDrive: Number((base.transmission.finalDrive * rpmScale).toFixed(3)),
      upshiftRpm: Math.round(base.transmission.upshiftRpm * rpmScale),
      downshiftRpm: Math.round(base.transmission.downshiftRpm * rpmScale)
    },
    brakes: {
      ...base.brakes,
      frontBias: opts.isFrontEngine ? 0.545 : 0.52
    }
  };
}
var ORECA_07_BASE = buildSpecVehicle({
  id: "oreca_07_gibson",
  name: "Oreca 07 Gibson",
  class: "LMP2",
  category: "prototype",
  year: 2024,
  description: "Regulated IMSA/WEC Gibson GK428 4.2L NA V8 LMP2 (restricted output, 950 kg minimum weight).",
  engineLabel: "4.2L Gibson GK428 NA V8",
  powerPS: 550,
  torqueNm: 478,
  weightKg: 950,
  topSpeedKmh: 308,
  frontWeightFraction: 0.465,
  wheelbaseM: 2.95,
  trackFrontM: 1.6,
  trackRearM: 1.59,
  redlineRpm: 8500,
  gearRatios: [2.88, 2.18, 1.72, 1.4, 1.16, 0.97],
  finalDrive: 3.25,
  dragCdA: 0.8,
  downforceClA: 3.55,
  aeroBalanceFront: 0.465,
  abs: false,
  tractionControl: 0.45,
  tireGrip: 1.72,
  audio: { architecture: "v8na", baseFreqHz: 110, cylinders: 8, turboBoost: 1, redlineRpm: 8500 },
  cockpitType: "prototype",
  cockpitEyeOffset: [-0.18, 0.43, 0.44],
  tireRadiusFront: 0.348,
  tireRadiusRear: 0.355
});
var ORECA_07_GIBSON = {
  ...ORECA_07_BASE,
  tires: {
    ...ORECA_07_BASE.tires,
    front: {
      ...ORECA_07_BASE.tires.front,
      pacejkaLat: { B: 14.2, C: 1.88, D: 1.72, E: 0.95 },
      pacejkaLong: { B: 15, C: 1.68, D: 1.71, E: 0.95 }
    },
    rear: {
      ...ORECA_07_BASE.tires.rear,
      pacejkaLat: { B: 14.2, C: 1.88, D: 1.71, E: 0.95 },
      pacejkaLong: { B: 15, C: 1.68, D: 1.69, E: 0.95 }
    }
  },
  suspension: {
    front: {
      ...ORECA_07_BASE.suspension.front,
      antiRollNmPerRad: 74e3
    },
    rear: {
      ...ORECA_07_BASE.suspension.rear,
      antiRollNmPerRad: 98e3
    }
  },
  steering: {
    maxWheelAngleDeg: 25,
    maxRateDegPerS: 440,
    highSpeedLockFraction: 0.42,
    speedSensitivityStartKmh: 72
  },
  brakes: {
    maxTorqueNm: 6400,
    frontBias: 0.545,
    padFrictionCoeff: 0.52,
    initialTempC: 290
  },
  assists: {
    tractionControl: 0.45,
    abs: false,
    stability: 0.34,
    counterSteer: 0.3,
    throttleRampS: 0.1,
    brakeRampS: 0.085
  }
};
var FERRARI_296_GT3 = buildGT3FromBenchmark({
  id: "ferrari_296_gt3",
  name: "Ferrari 296 GT3",
  year: 2024,
  description: "3.0L 120-degree twin-turbo V6 GT3 challenger with agile mid-engine balance.",
  engineLabel: "3.0L 120\xB0 Twin-Turbo V6",
  isFrontEngine: false,
  wheelbaseM: 2.66,
  trackFrontM: 1.66,
  trackRearM: 1.64,
  redlineRpm: 8e3,
  audio: { architecture: "v6turbo", baseFreqHz: 102, cylinders: 6, turboBoost: 1.55, redlineRpm: 8e3 },
  cockpitEyeOffset: [0.31, 0.5, 0.16]
});
var BMW_M4_GT3 = buildGT3FromBenchmark({
  id: "bmw_m4_gt3",
  name: "BMW M4 GT3",
  year: 2024,
  description: "Front-mid P58 3.0L twin-turbo inline-six endurance GT3 with planted front stability.",
  engineLabel: "3.0L Twin-Turbo Inline-6",
  isFrontEngine: true,
  wheelbaseM: 2.917,
  trackFrontM: 1.67,
  trackRearM: 1.66,
  redlineRpm: 7400,
  audio: { architecture: "inline6turbo", baseFreqHz: 92, cylinders: 6, turboBoost: 1.5, redlineRpm: 7400 },
  cockpitEyeOffset: [0.31, 0.64, -0.36]
});
var CORVETTE_Z06_GT3_R = buildGT3FromBenchmark({
  id: "corvette_z06_gt3_r",
  name: "Chevrolet Corvette Z06 GT3.R",
  year: 2024,
  description: "5.5L LT6 flat-plane-crank naturally aspirated V8 GT3 machine for WEC LMGT3 and IMSA GTD PRO.",
  engineLabel: "5.5L Flat-Plane NA V8",
  isFrontEngine: false,
  wheelbaseM: 2.722,
  trackFrontM: 1.665,
  trackRearM: 1.655,
  redlineRpm: 8600,
  audio: { architecture: "v8flat", baseFreqHz: 112, cylinders: 8, turboBoost: 1, redlineRpm: 8600 },
  cockpitEyeOffset: [0.32, 0.54, -0.04]
});
var FERRARI_499P = buildHypercarFromBenchmark({
  id: "ferrari_499p",
  name: "Ferrari 499P LMH",
  year: 2024,
  description: "Le Mans winning 3.0L twin-turbo V6 LMH prototype with front-axle ERS recovery.",
  engineLabel: "3.0L Twin-Turbo V6 Hybrid",
  wheelbaseM: 3.15,
  trackFrontM: 1.625,
  trackRearM: 1.605,
  redlineRpm: 9500,
  audio: { architecture: "v6turbo", baseFreqHz: 118, cylinders: 6, turboBoost: 1.65, redlineRpm: 9500 },
  cockpitEyeOffset: [0.16, 0.42, 0.42]
});
var TOYOTA_GR010 = buildHypercarFromBenchmark({
  id: "toyota_gr010",
  name: "Toyota GR010 Hybrid",
  year: 2024,
  description: "3.5L twin-turbo V6 LMH championship prototype engineered for stint consistency.",
  engineLabel: "3.5L Twin-Turbo V6 Hybrid",
  wheelbaseM: 3.13,
  trackFrontM: 1.62,
  trackRearM: 1.6,
  redlineRpm: 9200,
  audio: { architecture: "v6turbo", baseFreqHz: 114, cylinders: 6, turboBoost: 1.6, redlineRpm: 9200 },
  cockpitEyeOffset: [0.16, 0.42, 0.42]
});
var CADILLAC_V_SERIES_R = buildHypercarFromBenchmark({
  id: "cadillac_v_series_r",
  name: "Cadillac V-Series.R",
  year: 2024,
  description: "5.5L naturally aspirated DOHC V8 LMDh prototype with unmistakable cross-plane bark.",
  engineLabel: "5.5L NA V8 Hybrid",
  wheelbaseM: 3.148,
  trackFrontM: 1.62,
  trackRearM: 1.6,
  redlineRpm: 8800,
  audio: { architecture: "v8na", baseFreqHz: 90, cylinders: 8, turboBoost: 1, redlineRpm: 8800 },
  cockpitEyeOffset: [0.16, 0.42, 0.42]
});
var BMW_M_HYBRID_V8 = buildHypercarFromBenchmark({
  id: "bmw_m_hybrid_v8",
  name: "BMW M Hybrid V8",
  year: 2024,
  description: "4.0L twin-turbo V8 LMDh prototype built on the Dallara spine for WEC and IMSA.",
  engineLabel: "4.0L Twin-Turbo V8 Hybrid",
  wheelbaseM: 3.148,
  trackFrontM: 1.62,
  trackRearM: 1.6,
  redlineRpm: 8600,
  audio: { architecture: "v8turbo", baseFreqHz: 112, cylinders: 8, turboBoost: 1.55, redlineRpm: 8600 },
  cockpitEyeOffset: [0.16, 0.42, 0.42]
});
var ACURA_ARX_06 = buildHypercarFromBenchmark({
  id: "acura_arx_06",
  name: "Acura ARX-06",
  class: "GTP",
  year: 2024,
  description: "High-revving 2.4L twin-turbo V6 IMSA GTP prototype built on the Oreca LMDh chassis.",
  engineLabel: "2.4L Twin-Turbo V6 Hybrid",
  wheelbaseM: 3.148,
  trackFrontM: 1.62,
  trackRearM: 1.6,
  redlineRpm: 1e4,
  audio: { architecture: "v6turbo", baseFreqHz: 124, cylinders: 6, turboBoost: 1.65, redlineRpm: 1e4 },
  cockpitEyeOffset: [0.11, 0.42, 0.52]
});
var ALPINE_A424 = buildHypercarFromBenchmark({
  id: "alpine_a424",
  name: "Alpine A424",
  year: 2024,
  description: "3.4L single-turbo Mecachrome V6 hybrid Hypercar targeting long-straight Le Mans efficiency.",
  engineLabel: "3.4L Single-Turbo V6 Hybrid",
  wheelbaseM: 3.148,
  trackFrontM: 1.62,
  trackRearM: 1.6,
  redlineRpm: 9e3,
  audio: { architecture: "v6turbo", baseFreqHz: 112, cylinders: 6, turboBoost: 1.5, redlineRpm: 9e3 },
  cockpitEyeOffset: [0.165, 0.41, 0.56]
});
var PEUGEOT_9X8_2024 = buildHypercarFromBenchmark({
  id: "peugeot_9x8_2024",
  name: "Peugeot 9X8 (2024 Spec)",
  year: 2024,
  description: "2.6L twin-turbo V6 hybrid AWD LMH updated with rear wing aero and staggered tire widths.",
  engineLabel: "2.6L Twin-Turbo V6 Hybrid",
  wheelbaseM: 3.045,
  trackFrontM: 1.61,
  trackRearM: 1.6,
  redlineRpm: 9200,
  audio: { architecture: "v6turbo", baseFreqHz: 116, cylinders: 6, turboBoost: 1.6, redlineRpm: 9200 },
  cockpitEyeOffset: [0.16, 0.42, 0.42]
});
var LAMBORGHINI_SC63 = buildHypercarFromBenchmark({
  id: "lamborghini_sc63",
  name: "Lamborghini SC63",
  year: 2024,
  description: "3.8L twin-turbo V8 Ligier-spined LMDh built for WEC and IMSA endurance competition.",
  engineLabel: "3.8L Twin-Turbo V8 Hybrid",
  wheelbaseM: 3.148,
  trackFrontM: 1.62,
  trackRearM: 1.6,
  redlineRpm: 8800,
  audio: { architecture: "v8turbo", baseFreqHz: 116, cylinders: 8, turboBoost: 1.6, redlineRpm: 8800 },
  cockpitEyeOffset: [0.16, 0.42, 0.42]
});
var LIGIER_JS_P320 = buildSpecVehicle({
  id: "ligier_js_p320",
  name: "Ligier JS P320",
  class: "LMP3",
  category: "prototype",
  year: 2024,
  description: "Nissan VK56 5.6L V8 LMP3 prototype for ELMS, Le Mans Cup, and Asian Le Mans Series.",
  engineLabel: "5.6L Nissan VK56 NA V8",
  powerPS: 460,
  torqueNm: 540,
  weightKg: 950,
  topSpeedKmh: 292,
  frontWeightFraction: 0.45,
  wheelbaseM: 2.86,
  trackFrontM: 1.58,
  trackRearM: 1.56,
  redlineRpm: 7200,
  gearRatios: [2.95, 2.2, 1.72, 1.38, 1.15, 0.98],
  finalDrive: 3.3,
  dragCdA: 0.88,
  downforceClA: 2.45,
  aeroBalanceFront: 0.45,
  abs: false,
  tractionControl: 0.4,
  tireGrip: 1.56,
  audio: { architecture: "v8na", baseFreqHz: 94, cylinders: 8, turboBoost: 1, redlineRpm: 7200 },
  cockpitType: "prototype",
  cockpitEyeOffset: [-0.23, 0.46, 0.38],
  tireRadiusFront: 0.34,
  tireRadiusRear: 0.348
});
var ASTON_MARTIN_VANTAGE_GT3_EVO = buildGT3FromBenchmark({
  id: "aston_martin_vantage_gt3_evo",
  name: "Aston Martin Vantage AMR GT3 Evo",
  year: 2024,
  description: "4.0L twin-turbo V8 front-mid GT3 contender with high-stability aero balance.",
  engineLabel: "4.0L Twin-Turbo V8",
  isFrontEngine: true,
  wheelbaseM: 2.704,
  trackFrontM: 1.66,
  trackRearM: 1.65,
  redlineRpm: 7200,
  audio: { architecture: "v8turbo", baseFreqHz: 92, cylinders: 8, turboBoost: 1.5, redlineRpm: 7200 },
  cockpitEyeOffset: [0.36, 0.54, -0.4]
});
var FORD_MUSTANG_GT3 = buildGT3FromBenchmark({
  id: "ford_mustang_gt3",
  name: "Ford Mustang GT3",
  year: 2024,
  description: "5.4L Coyote-based naturally aspirated V8 GT3 racer developed by Ford Performance and Multimatic.",
  engineLabel: "5.4L NA Coyote V8",
  isFrontEngine: true,
  wheelbaseM: 2.72,
  trackFrontM: 1.67,
  trackRearM: 1.66,
  redlineRpm: 7800,
  audio: { architecture: "v8na", baseFreqHz: 96, cylinders: 8, turboBoost: 1, redlineRpm: 7800 },
  cockpitEyeOffset: [0.3, 0.57, -0.26]
});
var MERCEDES_AMG_GT3_EVO = buildGT3FromBenchmark({
  id: "mercedes_amg_gt3_evo",
  name: "Mercedes-AMG GT3 Evo",
  year: 2024,
  description: "6.2L M159 naturally aspirated V8 endurance icon built for long-stint predictability.",
  engineLabel: "6.2L NA V8",
  isFrontEngine: true,
  wheelbaseM: 2.63,
  trackFrontM: 1.665,
  trackRearM: 1.655,
  redlineRpm: 7400,
  audio: { architecture: "v8na", baseFreqHz: 94, cylinders: 8, turboBoost: 1, redlineRpm: 7400 },
  cockpitEyeOffset: [0.41, 0.55, -0.46]
});
var AUDI_R8_LMS_GT3_EVO2 = buildGT3FromBenchmark({
  id: "audi_r8_lms_gt3_evo2",
  name: "Audi R8 LMS GT3 Evo II",
  year: 2024,
  description: "5.2L naturally aspirated V10 mid-engine GT3 specialist with screaming top-end.",
  engineLabel: "5.2L NA V10",
  isFrontEngine: false,
  wheelbaseM: 2.65,
  trackFrontM: 1.66,
  trackRearM: 1.65,
  redlineRpm: 8700,
  audio: { architecture: "v10na", baseFreqHz: 128, cylinders: 10, turboBoost: 1, redlineRpm: 8700 },
  cockpitEyeOffset: [0.33, 0.52, 0.24]
});
var MCLAREN_720S_GT3_EVO = buildGT3FromBenchmark({
  id: "mclaren_720s_gt3_evo",
  name: "McLaren 720S GT3 Evo",
  year: 2024,
  description: "Carbon-tub 4.0L twin-turbo V8 GT3 weapon tuned for razor-sharp high-speed turn-in.",
  engineLabel: "4.0L Twin-Turbo V8",
  isFrontEngine: false,
  wheelbaseM: 2.67,
  trackFrontM: 1.66,
  trackRearM: 1.65,
  redlineRpm: 8200,
  audio: { architecture: "v8turbo", baseFreqHz: 108, cylinders: 8, turboBoost: 1.6, redlineRpm: 8200 },
  cockpitEyeOffset: [0.28, 0.55, 0.24]
});
var PORSCHE_718_CAYMAN_GT4_RS = buildSpecVehicle({
  id: "porsche_718_cayman_gt4_rs",
  name: "Porsche 718 Cayman GT4 RS Clubsport",
  class: "GT4",
  category: "gt",
  year: 2024,
  description: "4.0L NA flat-six 9,000 RPM GT4 Clubsport racer with balanced mid-engine chassis.",
  engineLabel: "4.0L NA Flat-6",
  powerPS: 460,
  torqueNm: 425,
  weightKg: 1335,
  topSpeedKmh: 268,
  frontWeightFraction: 0.45,
  wheelbaseM: 2.482,
  trackFrontM: 1.56,
  trackRearM: 1.545,
  redlineRpm: 9e3,
  gearRatios: [3.4, 2.42, 1.85, 1.48, 1.24, 1.08],
  finalDrive: 3.6,
  dragCdA: 0.92,
  downforceClA: 1.8,
  aeroBalanceFront: 0.43,
  abs: true,
  tractionControl: 0.65,
  audio: { architecture: "flat6", baseFreqHz: 94, cylinders: 6, turboBoost: 1, redlineRpm: 9e3 },
  cockpitType: "gt",
  cockpitEyeOffset: [0.335, 0.57, -0.05]
});
var TOYOTA_GR_SUPRA_GT4_EVO = buildSpecVehicle({
  id: "toyota_gr_supra_gt4_evo",
  name: "Toyota GR Supra GT4 EVO",
  class: "GT4",
  category: "gt",
  year: 2024,
  description: "3.0L single-scroll turbo inline-six GT4 touring/endurance club racer.",
  engineLabel: "3.0L Turbo Inline-6",
  powerPS: 460,
  torqueNm: Math.round(425 / (7200 / 9e3)),
  weightKg: 1335,
  topSpeedKmh: 268,
  frontWeightFraction: 0.5,
  wheelbaseM: 2.47,
  trackFrontM: 1.59,
  trackRearM: 1.58,
  redlineRpm: 7200,
  gearRatios: [3.4, 2.42, 1.85, 1.48, 1.24, 1.08],
  finalDrive: Number((3.6 * (7200 / 9e3)).toFixed(3)),
  dragCdA: 0.92,
  downforceClA: 1.8,
  aeroBalanceFront: 0.44,
  abs: true,
  tractionControl: 0.65,
  audio: { architecture: "inline6turbo", baseFreqHz: 86, cylinders: 6, turboBoost: 1.45, redlineRpm: 7200 },
  cockpitType: "gt",
  cockpitEyeOffset: [-0.39, 0.55, -0.4]
});
function build2026F1Car(opts) {
  return {
    ...REDBULL_RB22_2026,
    id: opts.id,
    name: opts.name,
    description: opts.description,
    modelPath: opts.modelPath ?? `/assets/cars/${opts.id}/model.glb`,
    modelOffset: opts.modelPath ? REDBULL_RB22_2026.modelOffset : [0, -0.41, 0],
    audioProfile: {
      ...REDBULL_RB22_2026.audioProfile,
      baseFreqHz: opts.baseFreqHz ?? 255
    },
    specs: {
      ...REDBULL_RB22_2026.specs,
      engine: opts.engineLabel
    }
  };
}
var FERRARI_SF26_2026 = build2026F1Car({
  id: "ferrari_sf26_2026",
  name: "Scuderia Ferrari SF-26",
  engineLabel: "1.6L Ferrari 067/6 V6 Turbo-Hybrid (400 kW ICE + 350 kW MGU-K)",
  description: "2026 Scuderia Ferrari SF-26 with active aero X/Z modes and Ferrari 067/6 power unit.",
  baseFreqHz: 262
});
var MCLAREN_MCL40_2026 = build2026F1Car({
  id: "mclaren_mcl40_2026",
  name: "McLaren MCL40",
  engineLabel: "1.6L Mercedes-AMG M17 V6 Turbo-Hybrid (400 kW ICE + 350 kW MGU-K)",
  description: "2026 McLaren Formula 1 MCL40 tuned for high-speed cornering downforce.",
  baseFreqHz: 252
});
var MERCEDES_W17_2026 = build2026F1Car({
  id: "mercedes_w17_2026",
  name: "Mercedes-AMG W17",
  engineLabel: "1.6L Mercedes-AMG M17 V6 Turbo-Hybrid (400 kW ICE + 350 kW MGU-K)",
  description: "2026 Mercedes-AMG Petronas W17 Silver Arrow with balanced active aero efficiency.",
  baseFreqHz: 250
});
var ASTON_MARTIN_AMR26_2026 = build2026F1Car({
  id: "aston_martin_amr26_2026",
  name: "Aston Martin AMR26",
  engineLabel: "1.6L Honda RA626H V6 Turbo-Hybrid (400 kW ICE + 350 kW MGU-K)",
  description: "2026 Aston Martin Aramco AMR26 powered by Honda RA626H hybrid unit.",
  baseFreqHz: 248
});
var ALPINE_A526_2026 = build2026F1Car({
  id: "alpine_a526_2026",
  name: "BWT Alpine A526",
  engineLabel: "1.6L Mercedes-AMG M17 V6 Turbo-Hybrid (400 kW ICE + 350 kW MGU-K)",
  description: "2026 BWT Alpine F1 A526 challenger running Mercedes customer power unit.",
  baseFreqHz: 249
});
var WILLIAMS_FW48_2026 = build2026F1Car({
  id: "williams_fw48_2026",
  name: "Williams FW48",
  engineLabel: "1.6L Mercedes-AMG M17 V6 Turbo-Hybrid (400 kW ICE + 350 kW MGU-K)",
  description: "2026 Atlassian Williams Racing FW48 featuring low-drag straight-line efficiency.",
  baseFreqHz: 251
});
var HAAS_VF26_2026 = build2026F1Car({
  id: "haas_vf26_2026",
  name: "Haas VF-26",
  engineLabel: "1.6L Ferrari 067/6 V6 Turbo-Hybrid (400 kW ICE + 350 kW MGU-K)",
  description: "2026 MoneyGram Haas F1 VF-26 powered by Ferrari 067/6 power unit.",
  baseFreqHz: 260
});
var RACING_BULLS_VCARB03_2026 = build2026F1Car({
  id: "racing_bulls_vcarb03_2026",
  name: "Racing Bulls VCARB 03",
  engineLabel: "1.6L Red Bull Ford V6 Turbo-Hybrid (400 kW ICE + 350 kW MGU-K)",
  description: "2026 Visa Cash App Racing Bulls VCARB 03 powered by Red Bull Ford power unit.",
  baseFreqHz: 256
});
var AUDI_R26_2026 = build2026F1Car({
  id: "audi_r26_2026",
  name: "Audi R26",
  engineLabel: "1.6L Audi AFR 26 Hybrid V6 Turbo (400 kW ICE + 350 kW MGU-K)",
  description: "2026 Audi F1 Team R26 works debut challenger.",
  baseFreqHz: 244
});
var CADILLAC_MAC26_2026 = build2026F1Car({
  id: "cadillac_mac26_2026",
  name: "Cadillac MAC-26",
  engineLabel: "1.6L Ferrari 067/6 V6 Turbo-Hybrid (400 kW ICE + 350 kW MGU-K)",
  description: "2026 Cadillac Formula 1 Team MAC-26 debut chassis.",
  baseFreqHz: 258
});
var ASTON_MARTIN_VALKYRIE_LMH = buildHypercarFromBenchmark({
  id: "aston_martin_valkyrie_lmh",
  name: "Aston Martin Valkyrie LMH",
  year: 2026,
  description: "Aston Martin Valkyrie LMH with a 6.5L naturally aspirated V12 and The Heart of Racing colours.",
  engineLabel: "6.5L naturally aspirated V12",
  wheelbaseM: 3.18,
  trackFrontM: 1.645,
  trackRearM: 1.64,
  redlineRpm: 9500,
  audio: { architecture: "v12", baseFreqHz: 168, cylinders: 12, turboBoost: 1, redlineRpm: 9500 },
  cockpitEyeOffset: [0.16, 0.42, 0.38]
});
ASTON_MARTIN_VALKYRIE_LMH.engine = {
  ...ASTON_MARTIN_VALKYRIE_LMH.engine,
  type: "ice",
  torqueCurve: ASTON_MARTIN_VALKYRIE_LMH.engine.torqueCurve.map(([rpm, tq]) => [
    rpm,
    Math.round(tq * 1.092)
  ])
};
ASTON_MARTIN_VALKYRIE_LMH.brakes = {
  ...ASTON_MARTIN_VALKYRIE_LMH.brakes,
  maxTorqueNm: 6600
};
delete ASTON_MARTIN_VALKYRIE_LMH.ers;
var LEXUS_RC_F_GT3 = buildGT3FromBenchmark({
  id: "lexus_rc_f_gt3",
  name: "Lexus RC F GT3",
  year: 2018,
  description: "Lexus RC F GT3 with a 5.4L naturally aspirated V8 and Emil Frey Racing colours.",
  engineLabel: "5.4L naturally aspirated V8",
  isFrontEngine: true,
  wheelbaseM: 2.73,
  trackFrontM: 1.7,
  trackRearM: 1.64,
  redlineRpm: 7500,
  audio: { architecture: "v8na", baseFreqHz: 112, cylinders: 8, turboBoost: 1, redlineRpm: 7500 },
  cockpitEyeOffset: [0.37, 0.56, -0.08]
});
var LAMBORGHINI_HURACAN_GT3_EVO2 = buildGT3FromBenchmark({
  id: "lamborghini_huracan_gt3_evo2",
  name: "Lamborghini Hurac\xE1n GT3 EVO2",
  year: 2023,
  description: "Lamborghini Hurac\xE1n GT3 EVO2 with a 5.2L naturally aspirated V10 and Lamborghini Squadra Corse colours.",
  engineLabel: "5.2L naturally aspirated V10",
  isFrontEngine: false,
  wheelbaseM: 2.62,
  trackFrontM: 1.61,
  trackRearM: 1.58,
  redlineRpm: 8500,
  audio: { architecture: "v10na", baseFreqHz: 140, cylinders: 10, turboBoost: 1, redlineRpm: 8500 },
  cockpitEyeOffset: [0.31, 0.5, 0.12]
});
function buildGT4FromBenchmark(opts) {
  const base = PORSCHE_718_CAYMAN_GT4_RS;
  const rpmScale = opts.redlineRpm / base.engine.redlineRpm;
  return {
    ...base,
    id: opts.id,
    name: opts.name,
    year: opts.year,
    description: opts.description,
    modelPath: `/assets/cars/${opts.id}/model.glb`,
    modelOffset: [0, -0.39, 0],
    cockpitEyeOffset: opts.cockpitEyeOffset,
    audioProfile: opts.audio,
    specs: {
      ...base.specs,
      engine: opts.engineLabel
    },
    chassis: {
      ...base.chassis,
      frontWeightFraction: opts.isFrontEngine ? 0.5 : 0.45,
      wheelbaseM: opts.wheelbaseM,
      trackFrontM: opts.trackFrontM,
      trackRearM: opts.trackRearM
    },
    engine: {
      ...base.engine,
      idleRpm: Math.round(base.engine.idleRpm * rpmScale),
      redlineRpm: opts.redlineRpm,
      limiterRpm: Math.round(base.engine.limiterRpm * rpmScale),
      torqueCurve: base.engine.torqueCurve.map(([rpm, tq]) => [
        Math.round(rpm * rpmScale),
        Math.round(tq / rpmScale)
      ])
    },
    transmission: {
      ...base.transmission,
      finalDrive: Number((base.transmission.finalDrive * rpmScale).toFixed(3)),
      upshiftRpm: Math.round(base.transmission.upshiftRpm * rpmScale),
      downshiftRpm: Math.round(base.transmission.downshiftRpm * rpmScale)
    }
  };
}
function buildTCRFromBenchmark(opts) {
  return buildSpecVehicle({
    id: opts.id,
    name: opts.name,
    class: "TCR",
    category: "gt",
    year: opts.year,
    description: opts.description,
    engineLabel: opts.engineLabel,
    powerPS: 340,
    torqueNm: 410,
    weightKg: 1265,
    topSpeedKmh: 250,
    frontWeightFraction: 0.6,
    wheelbaseM: opts.wheelbaseM,
    trackFrontM: opts.trackFrontM,
    trackRearM: opts.trackRearM,
    redlineRpm: 7e3,
    gearRatios: [3.35, 2.38, 1.82, 1.45, 1.2, 1.02],
    finalDrive: 3.3,
    dragCdA: 0.86,
    downforceClA: 1.25,
    aeroBalanceFront: 0.56,
    abs: true,
    tractionControl: 0.55,
    audio: opts.audio,
    cockpitType: "gt",
    cockpitEyeOffset: opts.cockpitEyeOffset,
    tireRadiusFront: 0.33,
    tireRadiusRear: 0.33,
    tireWidthFront: 0.25,
    tireWidthRear: 0.25,
    tireGrip: 1.42
  });
}
var GENESIS_GMR_001 = buildHypercarFromBenchmark({
  id: "genesis_gmr_001",
  name: "Genesis GMR-001 Hypercar",
  year: 2026,
  description: "3.2L twin-turbo V8 LMDh Hypercar built by Genesis Magma Racing for WEC and Le Mans.",
  engineLabel: "3.2L Twin-Turbo V8 Hybrid",
  wheelbaseM: 3.148,
  trackFrontM: 1.62,
  trackRearM: 1.6,
  redlineRpm: 8200,
  audio: { architecture: "v8turbo", baseFreqHz: 108, cylinders: 8, turboBoost: 1.55, redlineRpm: 8200 },
  cockpitEyeOffset: [0.16, 0.42, 0.42]
});
var GLICKENHAUS_SCG_007 = buildHypercarFromBenchmark({
  id: "glickenhaus_scg_007",
  name: "Glickenhaus SCG 007 LMH",
  year: 2023,
  description: "Non-hybrid 3.5L Pipo Moteurs twin-turbo V8 Le Mans Hypercar campaigned at Le Mans.",
  engineLabel: "3.5L Twin-Turbo V8",
  wheelbaseM: 3.05,
  trackFrontM: 1.62,
  trackRearM: 1.6,
  redlineRpm: 8e3,
  audio: { architecture: "v8turbo", baseFreqHz: 104, cylinders: 8, turboBoost: 1.5, redlineRpm: 8e3 },
  cockpitEyeOffset: [0.16, 0.42, 0.42]
});
GLICKENHAUS_SCG_007.engine = {
  ...GLICKENHAUS_SCG_007.engine,
  type: "ice",
  torqueCurve: GLICKENHAUS_SCG_007.engine.torqueCurve.map(([rpm, tq]) => [
    rpm,
    Math.round(tq * 1.092)
  ])
};
delete GLICKENHAUS_SCG_007.ers;
var ISOTTA_FRASCHINI_TIPO6 = buildHypercarFromBenchmark({
  id: "isotta_fraschini_tipo6",
  name: "Isotta Fraschini Tipo 6 LMH-C",
  year: 2024,
  description: "3.0L HWA single-turbo V6 hybrid AWD Le Mans Hypercar.",
  engineLabel: "3.0L Turbo V6 Hybrid",
  wheelbaseM: 3.06,
  trackFrontM: 1.62,
  trackRearM: 1.6,
  redlineRpm: 8500,
  audio: { architecture: "v6turbo", baseFreqHz: 112, cylinders: 6, turboBoost: 1.6, redlineRpm: 8500 },
  cockpitEyeOffset: [0.16, 0.42, 0.42]
});
var DALLARA_P217_GIBSON = {
  ...ORECA_07_GIBSON,
  id: "dallara_p217_gibson",
  name: "Dallara P217 Gibson",
  year: 2024,
  description: "Dallara P217 LMP2 chassis powered by the regulated 4.2L Gibson GK428 NA V8.",
  modelPath: "/assets/cars/dallara_p217_gibson/model.glb",
  modelOffset: [0, -0.4, 0]
};
var PORSCHE_911_GT3_CUP_992 = buildSpecVehicle({
  id: "porsche_911_gt3_cup_992",
  name: "Porsche 911 GT3 Cup (992)",
  class: "Cup",
  category: "gt",
  year: 2025,
  description: "Cup 2 spec 4.0L naturally aspirated flat-six 992 GT3 Cup without ABS for NLS and N\xFCrburgring 24h.",
  engineLabel: "4.0L NA Flat-6",
  powerPS: 510,
  torqueNm: 470,
  weightKg: 1260,
  topSpeedKmh: 285,
  frontWeightFraction: 0.41,
  wheelbaseM: 2.457,
  trackFrontM: 1.595,
  trackRearM: 1.56,
  redlineRpm: 8750,
  gearRatios: [3.2, 2.28, 1.78, 1.46, 1.24, 1.07],
  finalDrive: 3.44,
  dragCdA: 0.9,
  downforceClA: 2.4,
  aeroBalanceFront: 0.44,
  abs: false,
  tractionControl: 0.35,
  audio: { architecture: "flat6", baseFreqHz: 98, cylinders: 6, turboBoost: 1, redlineRpm: 8750 },
  cockpitType: "gt",
  cockpitEyeOffset: [0.31, 0.54, 0.08]
});
var BMW_M2_CS_RACING = buildSpecVehicle({
  id: "bmw_m2_cs_racing",
  name: "BMW M2 CS Racing",
  class: "Cup",
  category: "gt",
  year: 2024,
  description: "NLS Cup 5 / SP8T spec 3.0L twin-turbo inline-six BMW M2 CS Racing endurance cup car.",
  engineLabel: "3.0L Twin-Turbo Inline-6",
  powerPS: 450,
  torqueNm: 550,
  weightKg: 1500,
  topSpeedKmh: 260,
  frontWeightFraction: 0.53,
  wheelbaseM: 2.693,
  trackFrontM: 1.579,
  trackRearM: 1.601,
  redlineRpm: 7200,
  gearRatios: [3.4, 2.42, 1.85, 1.48, 1.24, 1.08],
  finalDrive: 3.1,
  dragCdA: 0.94,
  downforceClA: 1.45,
  aeroBalanceFront: 0.47,
  abs: true,
  tractionControl: 0.6,
  audio: { architecture: "inline6turbo", baseFreqHz: 88, cylinders: 6, turboBoost: 1.45, redlineRpm: 7200 },
  cockpitType: "gt",
  cockpitEyeOffset: [0.32, 0.6, -0.25]
});
var SCG_004C = buildSpecVehicle({
  id: "scg_004c",
  name: "Glickenhaus SCG 004C",
  class: "SP-X",
  category: "gt",
  year: 2024,
  description: "N\xFCrburgring 24h SP-X central-seat 6.2L naturally aspirated V8 endurance special.",
  engineLabel: "6.2L NA V8",
  powerPS: 540,
  torqueNm: 560,
  weightKg: 1320,
  topSpeedKmh: 290,
  frontWeightFraction: 0.44,
  wheelbaseM: 2.68,
  trackFrontM: 1.64,
  trackRearM: 1.63,
  redlineRpm: 7200,
  gearRatios: [3.2, 2.28, 1.78, 1.46, 1.24, 1.07],
  finalDrive: 2.95,
  dragCdA: 0.89,
  downforceClA: 3.1,
  aeroBalanceFront: 0.45,
  abs: true,
  tractionControl: 0.55,
  audio: { architecture: "v8na", baseFreqHz: 94, cylinders: 8, turboBoost: 1, redlineRpm: 7200 },
  cockpitType: "gt",
  cockpitEyeOffset: [0, 0.52, 0.16]
});
var KTM_XBOW_GT2 = buildSpecVehicle({
  id: "ktm_xbow_gt2",
  name: "KTM X-Bow GT2",
  class: "SP-X",
  category: "gt",
  year: 2024,
  description: "Lightweight carbon-monocoque SP-X N\xFCrburgring 24h contender powered by a 2.5L 5-cylinder turbo.",
  engineLabel: "2.5L Turbo Inline-5",
  powerPS: 530,
  torqueNm: 550,
  weightKg: 1048,
  topSpeedKmh: 285,
  frontWeightFraction: 0.43,
  wheelbaseM: 2.85,
  trackFrontM: 1.64,
  trackRearM: 1.62,
  redlineRpm: 7e3,
  gearRatios: [3.2, 2.28, 1.78, 1.46, 1.24, 1.07],
  finalDrive: 2.86,
  dragCdA: 0.88,
  downforceClA: 2.75,
  aeroBalanceFront: 0.44,
  abs: true,
  tractionControl: 0.5,
  audio: { architecture: "inline6turbo", baseFreqHz: 106, cylinders: 5, turboBoost: 1.55, redlineRpm: 7e3 },
  cockpitType: "gt",
  cockpitEyeOffset: [0.24, 0.46, 0.22]
});
var BMW_M4_GT4 = buildGT4FromBenchmark({
  id: "bmw_m4_gt4",
  name: "BMW M4 GT4 (F82)",
  year: 2018,
  description: "NLS SP10 and N24 GT4 contender powered by a 3.0L twin-turbo inline-six.",
  engineLabel: "3.0L Twin-Turbo Inline-6",
  isFrontEngine: true,
  wheelbaseM: 2.812,
  trackFrontM: 1.59,
  trackRearM: 1.6,
  redlineRpm: 7200,
  audio: { architecture: "inline6turbo", baseFreqHz: 88, cylinders: 6, turboBoost: 1.45, redlineRpm: 7200 },
  cockpitEyeOffset: [0.31, 0.62, -0.34]
});
var MERCEDES_AMG_GT4 = buildGT4FromBenchmark({
  id: "mercedes_amg_gt4",
  name: "Mercedes-AMG GT4",
  year: 2024,
  description: "4.0L twin-turbo V8 SP10 endurance GT4 engineered for consistent Nordschleife stints.",
  engineLabel: "4.0L Twin-Turbo V8",
  isFrontEngine: true,
  wheelbaseM: 2.63,
  trackFrontM: 1.66,
  trackRearM: 1.65,
  redlineRpm: 7e3,
  audio: { architecture: "v8turbo", baseFreqHz: 90, cylinders: 8, turboBoost: 1.45, redlineRpm: 7e3 },
  cockpitEyeOffset: [0.39, 0.55, -0.44]
});
var AUDI_R8_LMS_GT4 = buildGT4FromBenchmark({
  id: "audi_r8_lms_gt4",
  name: "Audi R8 LMS GT4",
  year: 2024,
  description: "5.2L naturally aspirated V10 mid-engine SP10 / GT4 customer racecar.",
  engineLabel: "5.2L NA V10",
  isFrontEngine: false,
  wheelbaseM: 2.65,
  trackFrontM: 1.64,
  trackRearM: 1.63,
  redlineRpm: 8500,
  audio: { architecture: "v10na", baseFreqHz: 124, cylinders: 10, turboBoost: 1, redlineRpm: 8500 },
  cockpitEyeOffset: [0.33, 0.52, 0.22]
});
var ASTON_MARTIN_VANTAGE_GT4 = buildGT4FromBenchmark({
  id: "aston_martin_vantage_gt4",
  name: "Aston Martin Vantage AMR GT4",
  year: 2024,
  description: "4.0L twin-turbo V8 SP10 / GT4 racer campaigned at N\xFCrburgring 24h and NLS.",
  engineLabel: "4.0L Twin-Turbo V8",
  isFrontEngine: true,
  wheelbaseM: 2.704,
  trackFrontM: 1.65,
  trackRearM: 1.64,
  redlineRpm: 7e3,
  audio: { architecture: "v8turbo", baseFreqHz: 90, cylinders: 8, turboBoost: 1.45, redlineRpm: 7e3 },
  cockpitEyeOffset: [0.35, 0.54, -0.38]
});
var ALPINE_A110_GT4 = buildGT4FromBenchmark({
  id: "alpine_a110_gt4",
  name: "Alpine A110 GT4",
  year: 2024,
  description: "Agile lightweight mid-engine 1.8L turbo I4 GT4 chassis built for technical endurance tracks.",
  engineLabel: "1.8L Turbo Inline-4",
  isFrontEngine: false,
  wheelbaseM: 2.42,
  trackFrontM: 1.56,
  trackRearM: 1.56,
  redlineRpm: 6800,
  audio: { architecture: "inline6turbo", baseFreqHz: 102, cylinders: 4, turboBoost: 1.45, redlineRpm: 6800 },
  cockpitEyeOffset: [0.31, 0.5, 0.08]
});
var MCLAREN_ARTURA_GT4 = buildGT4FromBenchmark({
  id: "mclaren_artura_gt4",
  name: "McLaren Artura GT4",
  year: 2024,
  description: "Carbon-tub 3.0L 120-degree twin-turbo V6 GT4 endurance challenger.",
  engineLabel: "3.0L Twin-Turbo V6",
  isFrontEngine: false,
  wheelbaseM: 2.64,
  trackFrontM: 1.63,
  trackRearM: 1.61,
  redlineRpm: 8200,
  audio: { architecture: "v6turbo", baseFreqHz: 104, cylinders: 6, turboBoost: 1.5, redlineRpm: 8200 },
  cockpitEyeOffset: [0.28, 0.52, 0.22]
});
var CUPRA_LEON_TCR = buildTCRFromBenchmark({
  id: "cupra_leon_tcr",
  name: "Cupra Leon TCR",
  year: 2024,
  description: "2.0L turbo NLS / N24 TCR touring car built by Cupra Racing.",
  engineLabel: "2.0L Turbo Inline-4",
  wheelbaseM: 2.665,
  trackFrontM: 1.655,
  trackRearM: 1.645,
  audio: { architecture: "inline6turbo", baseFreqHz: 95, cylinders: 4, turboBoost: 1.5, redlineRpm: 7e3 },
  cockpitEyeOffset: [0.32, 0.61, -0.22]
});
function solveFinalDrive(redlineRpm, tireRadiusM, topGearRatio, targetKmh) {
  const wheelOmega = targetKmh * 1.04 / 3.6 / tireRadiusM;
  const engOmega = redlineRpm * 2 * Math.PI / 60;
  return Number((engOmega / (wheelOmega * topGearRatio)).toFixed(3));
}
function buildGT2FromBenchmark(opts) {
  const topSpeedKmh = opts.topSpeedKmh ?? 305;
  const gearRatios = [3.15, 2.24, 1.75, 1.44, 1.21, 1.05];
  return buildSpecVehicle({
    id: opts.id,
    name: opts.name,
    class: "GT2",
    category: "gt",
    year: opts.year,
    description: opts.description,
    engineLabel: opts.engineLabel,
    powerPS: opts.powerPS,
    torqueNm: opts.torqueNm,
    weightKg: opts.weightKg,
    topSpeedKmh,
    frontWeightFraction: opts.isFrontEngine ? 0.48 : 0.43,
    wheelbaseM: opts.wheelbaseM,
    trackFrontM: opts.trackFrontM,
    trackRearM: opts.trackRearM,
    redlineRpm: opts.redlineRpm,
    gearRatios,
    finalDrive: solveFinalDrive(opts.redlineRpm, 0.348, gearRatios[5], topSpeedKmh),
    dragCdA: 0.85,
    downforceClA: 2.35,
    aeroBalanceFront: 0.44,
    abs: true,
    tractionControl: 0.55,
    audio: opts.audio,
    cockpitType: "gt",
    cockpitEyeOffset: opts.cockpitEyeOffset,
    tireRadiusFront: 0.342,
    tireRadiusRear: 0.354,
    tireGrip: 1.72
  });
}
function buildSP3TFromBenchmark(opts) {
  const gearRatios = [3.35, 2.38, 1.82, 1.45, 1.2, 1.02];
  return buildSpecVehicle({
    id: opts.id,
    name: opts.name,
    class: "SP3T",
    category: "gt",
    year: opts.year,
    description: opts.description,
    engineLabel: opts.engineLabel,
    powerPS: opts.powerPS,
    torqueNm: opts.torqueNm,
    weightKg: opts.weightKg,
    topSpeedKmh: opts.topSpeedKmh,
    frontWeightFraction: opts.frontWeightFraction,
    wheelbaseM: opts.wheelbaseM,
    trackFrontM: opts.trackFrontM,
    trackRearM: opts.trackRearM,
    redlineRpm: opts.redlineRpm,
    gearRatios,
    finalDrive: solveFinalDrive(opts.redlineRpm, 0.325, gearRatios[5], opts.topSpeedKmh),
    dragCdA: 0.88,
    downforceClA: 1.15,
    aeroBalanceFront: 0.5,
    abs: true,
    tractionControl: 0.5,
    audio: opts.audio,
    cockpitType: "gt",
    cockpitEyeOffset: opts.cockpitEyeOffset,
    tireRadiusFront: 0.325,
    tireRadiusRear: 0.325,
    tireWidthFront: 0.245,
    tireWidthRear: 0.245,
    tireGrip: 1.4
  });
}
function buildVT2FromBenchmark(opts) {
  const gearRatios = [3.4, 2.4, 1.84, 1.46, 1.21, 1.02];
  return buildSpecVehicle({
    id: opts.id,
    name: opts.name,
    class: "VT2",
    category: "gt",
    year: opts.year,
    description: opts.description,
    engineLabel: opts.engineLabel,
    powerPS: opts.powerPS,
    torqueNm: opts.torqueNm,
    weightKg: opts.weightKg,
    topSpeedKmh: opts.topSpeedKmh,
    frontWeightFraction: opts.frontWeightFraction,
    wheelbaseM: opts.wheelbaseM,
    trackFrontM: opts.trackFrontM,
    trackRearM: opts.trackRearM,
    redlineRpm: opts.redlineRpm,
    gearRatios,
    finalDrive: solveFinalDrive(opts.redlineRpm, 0.32, gearRatios[5], opts.topSpeedKmh),
    dragCdA: 0.9,
    downforceClA: 0.85,
    aeroBalanceFront: 0.5,
    abs: true,
    tractionControl: 0.5,
    audio: opts.audio,
    cockpitType: "gt",
    cockpitEyeOffset: opts.cockpitEyeOffset,
    tireRadiusFront: 0.32,
    tireRadiusRear: 0.32,
    tireWidthFront: 0.235,
    tireWidthRear: 0.235,
    tireGrip: 1.34
  });
}
function buildWave2Cup(opts) {
  const r = opts.tireRadiusM ?? 0.34;
  const gearRatios = [3.25, 2.32, 1.8, 1.46, 1.22, 1.05];
  return buildSpecVehicle({
    id: opts.id,
    name: opts.name,
    class: "Cup",
    category: "gt",
    year: opts.year,
    description: opts.description,
    engineLabel: opts.engineLabel,
    powerPS: opts.powerPS,
    torqueNm: opts.torqueNm,
    weightKg: opts.weightKg,
    topSpeedKmh: opts.topSpeedKmh,
    frontWeightFraction: opts.frontWeightFraction,
    wheelbaseM: opts.wheelbaseM,
    trackFrontM: opts.trackFrontM,
    trackRearM: opts.trackRearM,
    redlineRpm: opts.redlineRpm,
    gearRatios,
    finalDrive: solveFinalDrive(opts.redlineRpm, r, gearRatios[5], opts.topSpeedKmh),
    dragCdA: opts.dragCdA,
    downforceClA: opts.downforceClA,
    aeroBalanceFront: 0.45,
    abs: opts.abs,
    tractionControl: 0.45,
    audio: opts.audio,
    cockpitType: "gt",
    cockpitEyeOffset: opts.cockpitEyeOffset,
    tireRadiusFront: r,
    tireRadiusRear: r + 4e-3,
    tireGrip: opts.tireGrip
  });
}
function buildWave2SPX(opts) {
  const gearRatios = [3.2, 2.28, 1.78, 1.46, 1.24, 1.07];
  return buildSpecVehicle({
    id: opts.id,
    name: opts.name,
    class: "SP-X",
    category: "gt",
    year: opts.year,
    description: opts.description,
    engineLabel: opts.engineLabel,
    powerPS: opts.powerPS,
    torqueNm: opts.torqueNm,
    weightKg: opts.weightKg,
    topSpeedKmh: opts.topSpeedKmh,
    frontWeightFraction: opts.frontWeightFraction,
    wheelbaseM: opts.wheelbaseM,
    trackFrontM: opts.trackFrontM,
    trackRearM: opts.trackRearM,
    redlineRpm: opts.redlineRpm,
    gearRatios,
    finalDrive: solveFinalDrive(opts.redlineRpm, 0.342, gearRatios[5], opts.topSpeedKmh),
    dragCdA: 0.89,
    downforceClA: 2.95,
    aeroBalanceFront: 0.45,
    abs: true,
    tractionControl: 0.5,
    audio: opts.audio,
    cockpitType: "gt",
    cockpitEyeOffset: opts.cockpitEyeOffset,
    tireRadiusFront: 0.34,
    tireRadiusRear: 0.348,
    tireGrip: 1.7
  });
}
var VANWALL_VANDERVELL_680 = buildHypercarFromBenchmark({
  id: "vanwall_vandervell_680",
  name: "Vanwall Vandervell 680 LMH",
  year: 2023,
  description: "Non-hybrid 4.5L naturally aspirated Gibson V8 Le Mans Hypercar.",
  engineLabel: "4.5L Gibson GL458 NA V8",
  wheelbaseM: 3.12,
  trackFrontM: 1.62,
  trackRearM: 1.6,
  redlineRpm: 8500,
  audio: { architecture: "v8na", baseFreqHz: 110, cylinders: 8, turboBoost: 1, redlineRpm: 8500 },
  cockpitEyeOffset: [0.16, 0.42, 0.42]
});
VANWALL_VANDERVELL_680.engine = {
  ...VANWALL_VANDERVELL_680.engine,
  type: "ice",
  torqueCurve: VANWALL_VANDERVELL_680.engine.torqueCurve.map(([rpm, tq]) => [
    rpm,
    Math.round(tq * 1.092)
  ])
};
delete VANWALL_VANDERVELL_680.ers;
var NISSAN_GTR_NISMO_GT3 = buildGT3FromBenchmark({
  id: "nissan_gtr_nismo_gt3",
  name: "Nissan GT-R NISMO GT3",
  year: 2018,
  description: "3.8L VR38DETT twin-turbo V6 front-mid GT3 built for endurance combat.",
  engineLabel: "3.8L Twin-Turbo V6",
  isFrontEngine: true,
  wheelbaseM: 2.78,
  trackFrontM: 1.67,
  trackRearM: 1.66,
  redlineRpm: 7e3,
  audio: { architecture: "v6turbo", baseFreqHz: 92, cylinders: 6, turboBoost: 1.55, redlineRpm: 7e3 },
  cockpitEyeOffset: [0.34, 0.56, -0.18]
});
var BENTLEY_CONTINENTAL_GT3 = buildGT3FromBenchmark({
  id: "bentley_continental_gt3",
  name: "Bentley Continental GT3",
  year: 2020,
  description: "4.0L twin-turbo V8 long-wheelbase GT3 cruiser with stable high-speed composure.",
  engineLabel: "4.0L Twin-Turbo V8",
  isFrontEngine: true,
  wheelbaseM: 2.851,
  trackFrontM: 1.68,
  trackRearM: 1.665,
  redlineRpm: 7200,
  audio: { architecture: "v8turbo", baseFreqHz: 90, cylinders: 8, turboBoost: 1.5, redlineRpm: 7200 },
  cockpitEyeOffset: [0.36, 0.58, -0.22]
});
var ACURA_NSX_GT3 = buildGT3FromBenchmark({
  id: "acura_nsx_gt3",
  name: "Honda / Acura NSX GT3 Evo",
  year: 2020,
  description: "Mid-engine 3.5L twin-turbo V6 GT3 challenger from IMSA, IGTC, and N24.",
  engineLabel: "3.5L Twin-Turbo V6",
  isFrontEngine: false,
  wheelbaseM: 2.63,
  trackFrontM: 1.66,
  trackRearM: 1.65,
  redlineRpm: 7500,
  audio: { architecture: "v6turbo", baseFreqHz: 98, cylinders: 6, turboBoost: 1.55, redlineRpm: 7500 },
  cockpitEyeOffset: [0.31, 0.5, 0.14]
});
var FERRARI_488_GT3 = buildGT3FromBenchmark({
  id: "ferrari_488_gt3",
  name: "Ferrari 488 GT3 Evo",
  year: 2020,
  description: "3.9L flat-plane twin-turbo V8 GT3 icon with sharp mid-corner agility.",
  engineLabel: "3.9L Twin-Turbo V8",
  isFrontEngine: false,
  wheelbaseM: 2.65,
  trackFrontM: 1.66,
  trackRearM: 1.645,
  redlineRpm: 7800,
  audio: { architecture: "v8turbo", baseFreqHz: 106, cylinders: 8, turboBoost: 1.55, redlineRpm: 7800 },
  cockpitEyeOffset: [0.31, 0.5, 0.14]
});
var FORD_GT_LM_BASE = buildGT3FromBenchmark({
  id: "ford_gt_lm_gte",
  name: "Ford GT LM GTE",
  year: 2016,
  description: "Le Mans winning 3.5L twin-turbo EcoBoost V6 LMGTE Pro chassis without ABS.",
  engineLabel: "3.5L Twin-Turbo EcoBoost V6",
  isFrontEngine: false,
  wheelbaseM: 2.71,
  trackFrontM: 1.66,
  trackRearM: 1.65,
  redlineRpm: 7400,
  audio: { architecture: "v6turbo", baseFreqHz: 96, cylinders: 6, turboBoost: 1.55, redlineRpm: 7400 },
  cockpitEyeOffset: [0.28, 0.48, 0.22]
});
var FORD_GT_LM_GTE = {
  ...FORD_GT_LM_BASE,
  class: "GTE",
  assists: { ...FORD_GT_LM_BASE.assists, abs: false }
};
var CORVETTE_C8R_BASE = buildGT3FromBenchmark({
  id: "corvette_c8r_gte",
  name: "Chevrolet Corvette C8.R GTE",
  year: 2020,
  description: "5.5L flat-plane naturally aspirated V8 LMGTE Pro machine without ABS.",
  engineLabel: "5.5L Flat-Plane NA V8",
  isFrontEngine: false,
  wheelbaseM: 2.722,
  trackFrontM: 1.665,
  trackRearM: 1.655,
  redlineRpm: 8600,
  audio: { architecture: "v8flat", baseFreqHz: 114, cylinders: 8, turboBoost: 1, redlineRpm: 8600 },
  cockpitEyeOffset: [0.32, 0.53, -0.02]
});
var CORVETTE_C8R_GTE = {
  ...CORVETTE_C8R_BASE,
  class: "GTE",
  assists: { ...CORVETTE_C8R_BASE.assists, abs: false }
};
var PORSCHE_911_GT2_RS_CLUBSPORT = buildGT2FromBenchmark({
  id: "porsche_911_gt2_rs_clubsport",
  name: "Porsche 911 GT2 RS Clubsport",
  year: 2019,
  description: "SP11 / GT2 700 PS 3.8L twin-turbo flat-six 991.2 Clubsport racer.",
  engineLabel: "3.8L Twin-Turbo Flat-6",
  powerPS: 700,
  torqueNm: 750,
  weightKg: 1390,
  isFrontEngine: false,
  wheelbaseM: 2.453,
  trackFrontM: 1.59,
  trackRearM: 1.57,
  redlineRpm: 7200,
  audio: { architecture: "flat6", baseFreqHz: 94, cylinders: 6, turboBoost: 1.55, redlineRpm: 7200 },
  cockpitEyeOffset: [0.31, 0.54, 0.08]
});
var MASERATI_MC20_GT2 = buildGT2FromBenchmark({
  id: "maserati_mc20_gt2",
  name: "Maserati MC20 GT2",
  year: 2024,
  description: "SP11 / SRO GT2 3.0L twin-turbo Nettuno V6 carbon-tub racer.",
  engineLabel: "3.0L Twin-Turbo V6",
  powerPS: 630,
  torqueNm: 730,
  weightKg: 1350,
  isFrontEngine: false,
  wheelbaseM: 2.7,
  trackFrontM: 1.655,
  trackRearM: 1.645,
  redlineRpm: 8e3,
  audio: { architecture: "v6turbo", baseFreqHz: 104, cylinders: 6, turboBoost: 1.6, redlineRpm: 8e3 },
  cockpitEyeOffset: [0.3, 0.5, 0.14]
});
var BMW_M3_E46_GTR = buildWave2SPX({
  id: "bmw_m3_e46_gtr",
  name: "BMW M3 GTR (E46) N24",
  year: 2005,
  description: "Legendary N\xFCrburgring 24h overall winner powered by the 4.0L P60B40 NA V8.",
  engineLabel: "4.0L P60B40 NA V8",
  powerPS: 500,
  torqueNm: 480,
  weightKg: 1120,
  topSpeedKmh: 290,
  frontWeightFraction: 0.5,
  wheelbaseM: 2.731,
  trackFrontM: 1.61,
  trackRearM: 1.6,
  redlineRpm: 8200,
  audio: { architecture: "v8flat", baseFreqHz: 108, cylinders: 8, turboBoost: 1, redlineRpm: 8200 },
  cockpitEyeOffset: [0.32, 0.58, -0.22]
});
var BMW_M3_E92_GT2 = buildWave2SPX({
  id: "bmw_m3_e92_gt2",
  name: "BMW M3 GT2 (E92) N24",
  year: 2010,
  description: "2010 N\xFCrburgring 24h overall winner with a 4.0L high-revving V8.",
  engineLabel: "4.0L P65B40 NA V8",
  powerPS: 500,
  torqueNm: 465,
  weightKg: 1245,
  topSpeedKmh: 290,
  frontWeightFraction: 0.49,
  wheelbaseM: 2.761,
  trackFrontM: 1.63,
  trackRearM: 1.62,
  redlineRpm: 8300,
  audio: { architecture: "v8flat", baseFreqHz: 110, cylinders: 8, turboBoost: 1, redlineRpm: 8300 },
  cockpitEyeOffset: [0.32, 0.58, -0.24]
});
var LAMBORGHINI_HURACAN_SUPER_TROFEO = buildWave2Cup({
  id: "lamborghini_huracan_super_trofeo",
  name: "Lamborghini Hurac\xE1n Super Trofeo EVO2",
  year: 2022,
  description: "620 PS 5.2L V10 one-make prototype-style cup racer with high top speed.",
  engineLabel: "5.2L NA V10",
  powerPS: 620,
  torqueNm: 570,
  weightKg: 1270,
  topSpeedKmh: 295,
  frontWeightFraction: 0.43,
  wheelbaseM: 2.62,
  trackFrontM: 1.62,
  trackRearM: 1.6,
  redlineRpm: 8500,
  dragCdA: 0.87,
  downforceClA: 2.45,
  tireGrip: 1.68,
  abs: true,
  audio: { architecture: "v10na", baseFreqHz: 136, cylinders: 10, turboBoost: 1, redlineRpm: 8500 },
  cockpitEyeOffset: [0.31, 0.5, 0.12]
});
var FERRARI_488_CHALLENGE_EVO = buildWave2Cup({
  id: "ferrari_488_challenge_evo",
  name: "Ferrari 488 Challenge EVO",
  year: 2021,
  description: "670 PS 3.9L twin-turbo V8 Ferrari one-make Challenge EVO racer.",
  engineLabel: "3.9L Twin-Turbo V8",
  powerPS: 670,
  torqueNm: 760,
  weightKg: 1340,
  topSpeedKmh: 298,
  frontWeightFraction: 0.43,
  wheelbaseM: 2.65,
  trackFrontM: 1.65,
  trackRearM: 1.64,
  redlineRpm: 8e3,
  dragCdA: 0.86,
  downforceClA: 2.35,
  tireGrip: 1.66,
  abs: true,
  audio: { architecture: "v8turbo", baseFreqHz: 108, cylinders: 8, turboBoost: 1.55, redlineRpm: 8e3 },
  cockpitEyeOffset: [0.31, 0.5, 0.14]
});
var BMW_325I_E90_CHALLENGE = buildWave2Cup({
  id: "bmw_325i_e90_challenge",
  name: "BMW 325i E90 Challenge",
  year: 2012,
  description: "Classic NLS BMW 325i Challenge by Goodyear rear-drive club endurance sedan.",
  engineLabel: "2.5L NA Inline-6",
  powerPS: 225,
  torqueNm: 265,
  weightKg: 1270,
  topSpeedKmh: 228,
  frontWeightFraction: 0.51,
  wheelbaseM: 2.76,
  trackFrontM: 1.52,
  trackRearM: 1.53,
  redlineRpm: 7200,
  dragCdA: 0.93,
  downforceClA: 0.85,
  tireGrip: 1.32,
  abs: true,
  tireRadiusM: 0.318,
  audio: { architecture: "inline6turbo", baseFreqHz: 82, cylinders: 6, turboBoost: 1, redlineRpm: 7200 },
  cockpitEyeOffset: [0.33, 0.63, -0.22]
});
var RENAULT_CLIO_RS_CUP = buildWave2Cup({
  id: "renault_clio_rs_cup",
  name: "Renault Clio RS Cup",
  year: 2013,
  description: "Nimble lightweight 1.6L turbo FWD club endurance cup hatchback.",
  engineLabel: "1.6L Turbo Inline-4",
  powerPS: 220,
  torqueNm: 270,
  weightKg: 1080,
  topSpeedKmh: 232,
  frontWeightFraction: 0.61,
  wheelbaseM: 2.589,
  trackFrontM: 1.52,
  trackRearM: 1.5,
  redlineRpm: 6800,
  dragCdA: 0.9,
  downforceClA: 1.05,
  tireGrip: 1.35,
  abs: true,
  tireRadiusM: 0.312,
  audio: { architecture: "inline6turbo", baseFreqHz: 94, cylinders: 4, turboBoost: 1.45, redlineRpm: 6800 },
  cockpitEyeOffset: [0.3, 0.63, -0.2]
});
var NISSAN_Z_GT4 = buildGT4FromBenchmark({
  id: "nissan_z_gt4",
  name: "Nissan Z GT4",
  year: 2023,
  description: "3.0L VR30DDTT twin-turbo V6 SP10 / SRO GT4 endurance contender.",
  engineLabel: "3.0L Twin-Turbo V6",
  isFrontEngine: true,
  wheelbaseM: 2.55,
  trackFrontM: 1.575,
  trackRearM: 1.595,
  redlineRpm: 7e3,
  audio: { architecture: "v6turbo", baseFreqHz: 90, cylinders: 6, turboBoost: 1.5, redlineRpm: 7e3 },
  cockpitEyeOffset: [0.32, 0.56, -0.26]
});
var LOTUS_EMIRA_GT4 = buildGT4FromBenchmark({
  id: "lotus_emira_gt4",
  name: "Lotus Emira GT4",
  year: 2023,
  description: "3.5L supercharged V6 mid-engine British GT4 track machine.",
  engineLabel: "3.5L Supercharged V6",
  isFrontEngine: false,
  wheelbaseM: 2.575,
  trackFrontM: 1.6,
  trackRearM: 1.6,
  redlineRpm: 7200,
  audio: { architecture: "v6turbo", baseFreqHz: 98, cylinders: 6, turboBoost: 1.4, redlineRpm: 7200 },
  cockpitEyeOffset: [0.3, 0.5, 0.1]
});
var GINETTA_G55_GT4 = buildGT4FromBenchmark({
  id: "ginetta_g55_gt4",
  name: "Ginetta G55 GT4",
  year: 2020,
  description: "Lightweight tubular-frame 3.7L NA V6 endurance GT4 racer.",
  engineLabel: "3.7L NA V6",
  isFrontEngine: true,
  wheelbaseM: 2.45,
  trackFrontM: 1.58,
  trackRearM: 1.57,
  redlineRpm: 7200,
  audio: { architecture: "v6turbo", baseFreqHz: 95, cylinders: 6, turboBoost: 1, redlineRpm: 7200 },
  cockpitEyeOffset: [0.31, 0.52, -0.18]
});
var HYUNDAI_ELANTRA_N_TCR = buildTCRFromBenchmark({
  id: "hyundai_elantra_n_tcr",
  name: "Hyundai Elantra N TCR",
  year: 2024,
  description: "N24 TCR class-winning 2.0L turbo front-wheel-drive touring sedan.",
  engineLabel: "2.0L Turbo Inline-4",
  wheelbaseM: 2.72,
  trackFrontM: 1.66,
  trackRearM: 1.65,
  audio: { architecture: "inline6turbo", baseFreqHz: 97, cylinders: 4, turboBoost: 1.5, redlineRpm: 7e3 },
  cockpitEyeOffset: [0.32, 0.61, -0.22]
});
var ALFA_ROMEO_GIULIETTA_TCR = buildTCRFromBenchmark({
  id: "alfa_romeo_giulietta_tcr",
  name: "Alfa Romeo Giulietta TCR",
  year: 2016,
  description: "1.75L turbo Italian TCR touring hatchback.",
  engineLabel: "1.75L Turbo Inline-4",
  wheelbaseM: 2.634,
  trackFrontM: 1.64,
  trackRearM: 1.63,
  audio: { architecture: "inline6turbo", baseFreqHz: 93, cylinders: 4, turboBoost: 1.5, redlineRpm: 7e3 },
  cockpitEyeOffset: [0.32, 0.62, -0.2]
});
var VW_GOLF_GTI_CLUBSPORT_24H = buildSP3TFromBenchmark({
  id: "vw_golf_gti_clubsport_24h",
  name: "VW Golf GTI Clubsport 24h",
  year: 2016,
  description: "NLS SP3T / AT Max Kruse Racing 2.0L turbo N\xFCrburgring endurance hatchback.",
  engineLabel: "2.0L Turbo Inline-4",
  powerPS: 340,
  torqueNm: 420,
  weightKg: 1240,
  topSpeedKmh: 250,
  frontWeightFraction: 0.6,
  wheelbaseM: 2.631,
  trackFrontM: 1.58,
  trackRearM: 1.56,
  redlineRpm: 7e3,
  audio: { architecture: "inline6turbo", baseFreqHz: 92, cylinders: 4, turboBoost: 1.5, redlineRpm: 7e3 },
  cockpitEyeOffset: [0.32, 0.64, -0.2]
});
var SUBARU_WRX_STI_NBR = buildSP3TFromBenchmark({
  id: "subaru_wrx_sti_nbr",
  name: "Subaru WRX STI NBR Challenge",
  year: 2020,
  description: "Multi-time N24 SP3T winner powered by the 2.0L EJ20 boxer turbo.",
  engineLabel: "2.0L Boxer Turbo AWD",
  powerPS: 340,
  torqueNm: 440,
  weightKg: 1220,
  topSpeedKmh: 252,
  frontWeightFraction: 0.56,
  wheelbaseM: 2.65,
  trackFrontM: 1.59,
  trackRearM: 1.58,
  redlineRpm: 7400,
  audio: { architecture: "flat6", baseFreqHz: 88, cylinders: 4, turboBoost: 1.55, redlineRpm: 7400 },
  cockpitEyeOffset: [-0.32, 0.62, -0.22]
});
var MINI_JCW_GP_SP3T = buildSP3TFromBenchmark({
  id: "mini_jcw_gp_sp3t",
  name: "Mini John Cooper Works GP",
  year: 2020,
  description: "N24 SP3T widebody 306 PS 2.0L turbo hot hatch.",
  engineLabel: "2.0L Turbo Inline-4",
  powerPS: 306,
  torqueNm: 450,
  weightKg: 1180,
  topSpeedKmh: 248,
  frontWeightFraction: 0.61,
  wheelbaseM: 2.495,
  trackFrontM: 1.545,
  trackRearM: 1.53,
  redlineRpm: 6800,
  audio: { architecture: "inline6turbo", baseFreqHz: 91, cylinders: 4, turboBoost: 1.5, redlineRpm: 6800 },
  cockpitEyeOffset: [0.3, 0.63, -0.18]
});
var TOYOTA_GR_YARIS_SP2T = buildSP3TFromBenchmark({
  id: "toyota_gr_yaris_sp2t",
  name: "Toyota GR Yaris SP2T",
  year: 2021,
  description: "NLS SP2T #385 agile 1.6L turbo 3-cylinder AWD endurance entry.",
  engineLabel: "1.6L Turbo Inline-3 AWD",
  powerPS: 280,
  torqueNm: 390,
  weightKg: 1190,
  topSpeedKmh: 238,
  frontWeightFraction: 0.57,
  wheelbaseM: 2.56,
  trackFrontM: 1.535,
  trackRearM: 1.545,
  redlineRpm: 7e3,
  audio: { architecture: "inline6turbo", baseFreqHz: 99, cylinders: 3, turboBoost: 1.55, redlineRpm: 7e3 },
  cockpitEyeOffset: [-0.3, 0.64, -0.2]
});
var HONDA_CIVIC_TYPE_R_H2 = buildSP3TFromBenchmark({
  id: "honda_civic_type_r_h2",
  name: "Honda Civic Type R (FL5) H2",
  year: 2023,
  description: "NLS H2 / SP3T 2.0L VTEC turbo endurance touring car.",
  engineLabel: "2.0L Turbo Inline-4",
  powerPS: 325,
  torqueNm: 420,
  weightKg: 1260,
  topSpeedKmh: 250,
  frontWeightFraction: 0.6,
  wheelbaseM: 2.735,
  trackFrontM: 1.61,
  trackRearM: 1.6,
  redlineRpm: 7e3,
  audio: { architecture: "inline6turbo", baseFreqHz: 98, cylinders: 4, turboBoost: 1.45, redlineRpm: 7e3 },
  cockpitEyeOffset: [0.32, 0.62, -0.22]
});
var DACIA_LOGAN_N24 = buildSP3TFromBenchmark({
  id: "dacia_logan_n24",
  name: "Dacia Logan Ollis Garage N24",
  year: 2026,
  description: "Fan-favorite N\xFCrburgring 24h underdog powered by a 2.0L Renault Sport engine.",
  engineLabel: "2.0L NA Inline-4",
  powerPS: 215,
  torqueNm: 230,
  weightKg: 1040,
  topSpeedKmh: 224,
  frontWeightFraction: 0.59,
  wheelbaseM: 2.63,
  trackFrontM: 1.49,
  trackRearM: 1.48,
  redlineRpm: 7200,
  audio: { architecture: "inline6turbo", baseFreqHz: 89, cylinders: 4, turboBoost: 1, redlineRpm: 7200 },
  cockpitEyeOffset: [0.32, 0.68, -0.18]
});
var PORSCHE_CAYMAN_981_V6 = buildVT2FromBenchmark({
  id: "porsche_cayman_981_v6",
  name: "Porsche Cayman S (981) V6",
  year: 2014,
  description: "NLS V5/V6 production endurance favorite with a 3.4L naturally aspirated flat-six.",
  engineLabel: "3.4L NA Flat-6",
  powerPS: 325,
  torqueNm: 370,
  weightKg: 1320,
  topSpeedKmh: 258,
  frontWeightFraction: 0.46,
  wheelbaseM: 2.475,
  trackFrontM: 1.526,
  trackRearM: 1.536,
  redlineRpm: 7600,
  audio: { architecture: "flat6", baseFreqHz: 90, cylinders: 6, turboBoost: 1, redlineRpm: 7600 },
  cockpitEyeOffset: [0.33, 0.56, -0.05]
});
var BMW_330I_G20_VT2 = buildVT2FromBenchmark({
  id: "bmw_330i_g20_vt2",
  name: "BMW 330i (G20) VT2-RWD",
  year: 2019,
  description: "NLS VT2-RWD class staple run by Adrenalin Motorsport and Team Sorg Rennsport.",
  engineLabel: "2.0L Turbo Inline-4",
  powerPS: 285,
  torqueNm: 420,
  weightKg: 1410,
  topSpeedKmh: 244,
  frontWeightFraction: 0.51,
  wheelbaseM: 2.851,
  trackFrontM: 1.589,
  trackRearM: 1.604,
  redlineRpm: 6800,
  audio: { architecture: "inline6turbo", baseFreqHz: 85, cylinders: 4, turboBoost: 1.45, redlineRpm: 6800 },
  cockpitEyeOffset: [0.34, 0.64, -0.24]
});
var VW_SCIROCCO_R_VT2 = buildVT2FromBenchmark({
  id: "vw_scirocco_r_vt2",
  name: "VW Scirocco R VT2-FWD",
  year: 2015,
  description: "NLS VT2-FWD Mathilda Racing #490 2.0L turbo front-drive coupe.",
  engineLabel: "2.0L Turbo Inline-4",
  powerPS: 280,
  torqueNm: 380,
  weightKg: 1310,
  topSpeedKmh: 242,
  frontWeightFraction: 0.61,
  wheelbaseM: 2.578,
  trackFrontM: 1.569,
  trackRearM: 1.575,
  redlineRpm: 6800,
  audio: { architecture: "inline6turbo", baseFreqHz: 87, cylinders: 4, turboBoost: 1.45, redlineRpm: 6800 },
  cockpitEyeOffset: [0.32, 0.6, -0.2]
});
var AUDI_S3_VT2 = buildVT2FromBenchmark({
  id: "audi_s3_vt2",
  name: "Audi S3 VT2-4WD",
  year: 2018,
  description: "NLS VT2-4WD #480 2.0L TFSI turbo all-wheel-drive production touring car.",
  engineLabel: "2.0L Turbo Inline-4 AWD",
  powerPS: 300,
  torqueNm: 400,
  weightKg: 1380,
  topSpeedKmh: 246,
  frontWeightFraction: 0.58,
  wheelbaseM: 2.631,
  trackFrontM: 1.552,
  trackRearM: 1.528,
  redlineRpm: 6800,
  audio: { architecture: "inline6turbo", baseFreqHz: 86, cylinders: 4, turboBoost: 1.45, redlineRpm: 6800 },
  cockpitEyeOffset: [0.32, 0.63, -0.22]
});
var TOYOTA_GT86_V3 = buildVT2FromBenchmark({
  id: "toyota_gt86_v3",
  name: "Toyota GT86 Cup V3",
  year: 2017,
  description: "NLS V3 balanced rear-drive 2.0L naturally aspirated boxer-four club coupe.",
  engineLabel: "2.0L NA Boxer-4",
  powerPS: 210,
  torqueNm: 215,
  weightKg: 1220,
  topSpeedKmh: 222,
  frontWeightFraction: 0.53,
  wheelbaseM: 2.57,
  trackFrontM: 1.52,
  trackRearM: 1.54,
  redlineRpm: 7400,
  audio: { architecture: "flat6", baseFreqHz: 84, cylinders: 4, turboBoost: 1, redlineRpm: 7400 },
  cockpitEyeOffset: [-0.32, 0.56, -0.18]
});
var MAZDA_MX5_ND_CUP = buildVT2FromBenchmark({
  id: "mazda_mx5_nd_cup",
  name: "Mazda MX-5 ND Cup V3",
  year: 2015,
  description: "Featherweight 2.0L naturally aspirated rear-drive endurance cup roadster.",
  engineLabel: "2.0L NA Inline-4",
  powerPS: 195,
  torqueNm: 205,
  weightKg: 1040,
  topSpeedKmh: 218,
  frontWeightFraction: 0.5,
  wheelbaseM: 2.31,
  trackFrontM: 1.495,
  trackRearM: 1.505,
  redlineRpm: 7500,
  audio: { architecture: "inline6turbo", baseFreqHz: 91, cylinders: 4, turboBoost: 1, redlineRpm: 7500 },
  cockpitEyeOffset: [-0.31, 0.54, -0.15]
});
var VEHICLE_DATABASE = {
  porsche_911_rsr_19_992: PORSCHE_992_RSR,
  redbull_rb22_2026: REDBULL_RB22_2026,
  ferrari_sf26_2026: FERRARI_SF26_2026,
  mclaren_mcl40_2026: MCLAREN_MCL40_2026,
  mercedes_w17_2026: MERCEDES_W17_2026,
  aston_martin_amr26_2026: ASTON_MARTIN_AMR26_2026,
  alpine_a526_2026: ALPINE_A526_2026,
  williams_fw48_2026: WILLIAMS_FW48_2026,
  haas_vf26_2026: HAAS_VF26_2026,
  racing_bulls_vcarb03_2026: RACING_BULLS_VCARB03_2026,
  audi_r26_2026: AUDI_R26_2026,
  cadillac_mac26_2026: CADILLAC_MAC26_2026,
  porsche_963_lmdh: PORSCHE_963_LMDH,
  oreca_07_gibson: ORECA_07_GIBSON,
  aston_martin_valkyrie_lmh: ASTON_MARTIN_VALKYRIE_LMH,
  lexus_rc_f_gt3: LEXUS_RC_F_GT3,
  lamborghini_huracan_gt3_evo2: LAMBORGHINI_HURACAN_GT3_EVO2,
  ferrari_296_gt3: FERRARI_296_GT3,
  bmw_m4_gt3: BMW_M4_GT3,
  corvette_z06_gt3_r: CORVETTE_Z06_GT3_R,
  ferrari_499p: FERRARI_499P,
  toyota_gr010: TOYOTA_GR010,
  cadillac_v_series_r: CADILLAC_V_SERIES_R,
  bmw_m_hybrid_v8: BMW_M_HYBRID_V8,
  acura_arx_06: ACURA_ARX_06,
  alpine_a424: ALPINE_A424,
  peugeot_9x8_2024: PEUGEOT_9X8_2024,
  lamborghini_sc63: LAMBORGHINI_SC63,
  ligier_js_p320: LIGIER_JS_P320,
  aston_martin_vantage_gt3_evo: ASTON_MARTIN_VANTAGE_GT3_EVO,
  ford_mustang_gt3: FORD_MUSTANG_GT3,
  mercedes_amg_gt3_evo: MERCEDES_AMG_GT3_EVO,
  audi_r8_lms_gt3_evo2: AUDI_R8_LMS_GT3_EVO2,
  mclaren_720s_gt3_evo: MCLAREN_720S_GT3_EVO,
  porsche_718_cayman_gt4_rs: PORSCHE_718_CAYMAN_GT4_RS,
  toyota_gr_supra_gt4_evo: TOYOTA_GR_SUPRA_GT4_EVO,
  genesis_gmr_001: GENESIS_GMR_001,
  glickenhaus_scg_007: GLICKENHAUS_SCG_007,
  isotta_fraschini_tipo6: ISOTTA_FRASCHINI_TIPO6,
  dallara_p217_gibson: DALLARA_P217_GIBSON,
  porsche_911_gt3_cup_992: PORSCHE_911_GT3_CUP_992,
  bmw_m2_cs_racing: BMW_M2_CS_RACING,
  scg_004c: SCG_004C,
  ktm_xbow_gt2: KTM_XBOW_GT2,
  bmw_m4_gt4: BMW_M4_GT4,
  mercedes_amg_gt4: MERCEDES_AMG_GT4,
  audi_r8_lms_gt4: AUDI_R8_LMS_GT4,
  aston_martin_vantage_gt4: ASTON_MARTIN_VANTAGE_GT4,
  alpine_a110_gt4: ALPINE_A110_GT4,
  mclaren_artura_gt4: MCLAREN_ARTURA_GT4,
  cupra_leon_tcr: CUPRA_LEON_TCR,
  vanwall_vandervell_680: VANWALL_VANDERVELL_680,
  nissan_gtr_nismo_gt3: NISSAN_GTR_NISMO_GT3,
  bentley_continental_gt3: BENTLEY_CONTINENTAL_GT3,
  acura_nsx_gt3: ACURA_NSX_GT3,
  ferrari_488_gt3: FERRARI_488_GT3,
  ford_gt_lm_gte: FORD_GT_LM_GTE,
  corvette_c8r_gte: CORVETTE_C8R_GTE,
  porsche_911_gt2_rs_clubsport: PORSCHE_911_GT2_RS_CLUBSPORT,
  maserati_mc20_gt2: MASERATI_MC20_GT2,
  bmw_m3_e46_gtr: BMW_M3_E46_GTR,
  bmw_m3_e92_gt2: BMW_M3_E92_GT2,
  lamborghini_huracan_super_trofeo: LAMBORGHINI_HURACAN_SUPER_TROFEO,
  ferrari_488_challenge_evo: FERRARI_488_CHALLENGE_EVO,
  bmw_325i_e90_challenge: BMW_325I_E90_CHALLENGE,
  renault_clio_rs_cup: RENAULT_CLIO_RS_CUP,
  nissan_z_gt4: NISSAN_Z_GT4,
  lotus_emira_gt4: LOTUS_EMIRA_GT4,
  ginetta_g55_gt4: GINETTA_G55_GT4,
  hyundai_elantra_n_tcr: HYUNDAI_ELANTRA_N_TCR,
  alfa_romeo_giulietta_tcr: ALFA_ROMEO_GIULIETTA_TCR,
  vw_golf_gti_clubsport_24h: VW_GOLF_GTI_CLUBSPORT_24H,
  subaru_wrx_sti_nbr: SUBARU_WRX_STI_NBR,
  mini_jcw_gp_sp3t: MINI_JCW_GP_SP3T,
  toyota_gr_yaris_sp2t: TOYOTA_GR_YARIS_SP2T,
  honda_civic_type_r_h2: HONDA_CIVIC_TYPE_R_H2,
  dacia_logan_n24: DACIA_LOGAN_N24,
  porsche_cayman_981_v6: PORSCHE_CAYMAN_981_V6,
  bmw_330i_g20_vt2: BMW_330I_G20_VT2,
  vw_scirocco_r_vt2: VW_SCIROCCO_R_VT2,
  audi_s3_vt2: AUDI_S3_VT2,
  toyota_gt86_v3: TOYOTA_GT86_V3,
  mazda_mx5_nd_cup: MAZDA_MX5_ND_CUP
};
var VehicleRegistry = class {
  static hasVehicle(id) {
    return Object.prototype.hasOwnProperty.call(VEHICLE_DATABASE, id);
  }
  static getVehicle(id) {
    return VEHICLE_DATABASE[id] ?? PORSCHE_992_RSR;
  }
  static getAllVehicles() {
    return Object.values(VEHICLE_DATABASE);
  }
  static getVehiclesByCategory(category) {
    return Object.values(VEHICLE_DATABASE).filter((v) => v.category === category);
  }
  static getVehiclesByTrim(trim) {
    return Object.values(VEHICLE_DATABASE).filter((v) => v.trim === trim);
  }
  static registerVehicle(entry) {
    VEHICLE_DATABASE[entry.id] = entry;
  }
};

// src/common/math.ts
function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

// src/common/car-setup.ts
var VALID_COMPOUNDS = /* @__PURE__ */ new Set([
  "slick_soft",
  "slick_medium",
  "slick_hard",
  "intermediate",
  "wet"
]);
var VALID_GEAR_SETS = /* @__PURE__ */ new Set(["short", "standard", "long"]);
var VALID_ECU_MAPS = /* @__PURE__ */ new Set(["quali", "race", "fuel_save", "wet"]);
function computeEffectiveGearRatios(profile, setup) {
  const baseRatios = profile.transmission.ratios;
  const count = baseRatios.length;
  if (Array.isArray(setup.customGearRatios) && setup.customGearRatios.length === count) {
    const out = [];
    for (let i = 0; i < count; i++) {
      const base = baseRatios[i];
      const raw = typeof setup.customGearRatios[i] === "number" && Number.isFinite(setup.customGearRatios[i]) ? setup.customGearRatios[i] : base;
      let val = clamp(Number(raw.toFixed(3)), Number((base * 0.85).toFixed(3)), Number((base * 1.15).toFixed(3)));
      if (i > 0 && val > out[i - 1] - 0.04) {
        val = Number(Math.max(0.55, out[i - 1] - 0.04).toFixed(3));
      }
      out.push(val);
    }
    return out;
  }
  return baseRatios.map((r, i) => {
    const t = count > 1 ? i / (count - 1) : 0;
    const mult = setup.gearRatioSet === "long" ? 1 - 0.09 * t : setup.gearRatioSet === "short" ? 1 + 0.06 * t : 1;
    return Number((r * mult).toFixed(3));
  });
}
function getDefaultRideHeightsForClass(carClass) {
  const cls = (carClass || "").toUpperCase();
  if (cls.includes("F1")) return { frontMm: 46, rearMm: 56 };
  if (cls.includes("LMH") || cls.includes("LMDH") || cls === "GTP" || cls.includes("LMP")) {
    return { frontMm: 50, rearMm: 62 };
  }
  if (cls.includes("GT4")) return { frontMm: 68, rearMm: 80 };
  return { frontMm: 60, rearMm: 72 };
}
function createDefaultCarSetup(profile) {
  const baseHeights = getDefaultRideHeightsForClass(profile.class);
  const compound = VALID_COMPOUNDS.has(
    profile.tires.compound
  ) ? profile.tires.compound : "slick_medium";
  const tcDefault = clamp(Math.round((profile.assists.tractionControl ?? 0.6) * 10), 0, 10);
  const absDefault = profile.assists.abs === false ? 0 : 8;
  return {
    ...DEFAULT_CAR_SETUP,
    frontRideHeightMm: baseHeights.frontMm,
    rearRideHeightMm: baseHeights.rearMm,
    drsEnabled: Boolean(profile.aero.drs),
    finalDriveRatio: profile.transmission.finalDrive,
    gearRatioSet: "standard",
    upshiftRpm: profile.transmission.upshiftRpm,
    frontSpringNPerM: profile.suspension.front.springNPerM,
    rearSpringNPerM: profile.suspension.rear.springNPerM,
    frontAntiRollNmPerRad: profile.suspension.front.antiRollNmPerRad,
    rearAntiRollNmPerRad: profile.suspension.rear.antiRollNmPerRad,
    frontBrakeBias: profile.brakes.frontBias,
    maxBrakeTorqueNm: profile.brakes.maxTorqueNm,
    tireCompound: compound,
    tcLevel: tcDefault,
    tcCutLevel: clamp(Math.round(tcDefault * 0.85), 0, 10),
    absLevel: absDefault,
    absEnabled: profile.assists.abs !== false,
    espGain: profile.assists.stability ?? DEFAULT_CAR_SETUP.espGain,
    counterSteerGain: profile.assists.counterSteer ?? DEFAULT_CAR_SETUP.counterSteerGain,
    highSpeedLockFraction: profile.steering.highSpeedLockFraction ?? DEFAULT_CAR_SETUP.highSpeedLockFraction
  };
}
function asFiniteNumber(val, fallback) {
  return typeof val === "number" && Number.isFinite(val) ? val : fallback;
}
function sanitizeCarSetup(raw, profile) {
  const base = createDefaultCarSetup(profile);
  if (!raw || typeof raw !== "object") {
    return base;
  }
  const baseFd = profile.transmission.finalDrive;
  const minFd = Math.min(2.5, Number((baseFd * 0.75).toFixed(2)));
  const maxFd = Math.max(5.5, Number((baseFd * 1.25).toFixed(2)));
  const minUpshift = Math.max(profile.engine.idleRpm + 500, Math.round(profile.engine.redlineRpm * 0.8));
  const maxUpshift = profile.engine.limiterRpm;
  const frontSpringBase = profile.suspension.front.springNPerM;
  const rearSpringBase = profile.suspension.rear.springNPerM;
  const frontArbBase = profile.suspension.front.antiRollNmPerRad;
  const rearArbBase = profile.suspension.rear.antiRollNmPerRad;
  const padRaw = asFiniteNumber(raw.brakePadCompound, base.brakePadCompound);
  const clampedPad = clamp(Math.round(padRaw), 1, 4);
  const absLevel = clamp(Math.round(asFiniteNumber(raw.absLevel, base.absLevel)), 0, 10);
  const absEnabled = typeof raw.absEnabled === "boolean" ? raw.absEnabled && absLevel > 0 : absLevel > 0;
  return {
    rearWingAngleDeg: clamp(asFiniteNumber(raw.rearWingAngleDeg, base.rearWingAngleDeg), 0, 20),
    frontSplitterClicks: clamp(Math.round(asFiniteNumber(raw.frontSplitterClicks, base.frontSplitterClicks)), 0, 8),
    frontRideHeightMm: clamp(Math.round(asFiniteNumber(raw.frontRideHeightMm, base.frontRideHeightMm)), 42, 95),
    rearRideHeightMm: clamp(Math.round(asFiniteNumber(raw.rearRideHeightMm, base.rearRideHeightMm)), 46, 105),
    drsEnabled: typeof raw.drsEnabled === "boolean" ? raw.drsEnabled : base.drsEnabled,
    finalDriveRatio: clamp(Number(asFiniteNumber(raw.finalDriveRatio, base.finalDriveRatio).toFixed(3)), minFd, maxFd),
    gearRatioSet: VALID_GEAR_SETS.has(raw.gearRatioSet) ? raw.gearRatioSet : base.gearRatioSet,
    customGearRatios: Array.isArray(raw.customGearRatios) && raw.customGearRatios.length === profile.transmission.ratios.length ? computeEffectiveGearRatios(profile, {
      gearRatioSet: VALID_GEAR_SETS.has(raw.gearRatioSet) ? raw.gearRatioSet : base.gearRatioSet,
      customGearRatios: raw.customGearRatios
    }) : void 0,
    upshiftRpm: clamp(Math.round(asFiniteNumber(raw.upshiftRpm, base.upshiftRpm)), minUpshift, maxUpshift),
    frontSpringNPerM: clamp(
      Math.round(asFiniteNumber(raw.frontSpringNPerM, base.frontSpringNPerM)),
      Math.round(frontSpringBase * 0.65),
      Math.round(frontSpringBase * 1.45)
    ),
    rearSpringNPerM: clamp(
      Math.round(asFiniteNumber(raw.rearSpringNPerM, base.rearSpringNPerM)),
      Math.round(rearSpringBase * 0.65),
      Math.round(rearSpringBase * 1.45)
    ),
    frontAntiRollNmPerRad: clamp(
      Math.round(asFiniteNumber(raw.frontAntiRollNmPerRad, base.frontAntiRollNmPerRad)),
      Math.round(frontArbBase * 0.45),
      Math.round(frontArbBase * 1.65)
    ),
    rearAntiRollNmPerRad: clamp(
      Math.round(asFiniteNumber(raw.rearAntiRollNmPerRad, base.rearAntiRollNmPerRad)),
      Math.round(rearArbBase * 0.45),
      Math.round(rearArbBase * 1.65)
    ),
    rideHeightOffsetM: clamp(asFiniteNumber(raw.rideHeightOffsetM, base.rideHeightOffsetM), -0.015, 0.02),
    frontBumpstopRangeMm: clamp(Math.round(asFiniteNumber(raw.frontBumpstopRangeMm, base.frontBumpstopRangeMm)), 5, 45),
    rearBumpstopRangeMm: clamp(Math.round(asFiniteNumber(raw.rearBumpstopRangeMm, base.rearBumpstopRangeMm)), 5, 50),
    frontBumpstopRateNPerMm: clamp(Math.round(asFiniteNumber(raw.frontBumpstopRateNPerMm, base.frontBumpstopRateNPerMm)), 200, 1200),
    rearBumpstopRateNPerMm: clamp(Math.round(asFiniteNumber(raw.rearBumpstopRateNPerMm, base.rearBumpstopRateNPerMm)), 200, 1200),
    frontBumpSlow: clamp(Number(asFiniteNumber(raw.frontBumpSlow, base.frontBumpSlow).toFixed(2)), 0.55, 1.6),
    frontBumpFast: clamp(Number(asFiniteNumber(raw.frontBumpFast, base.frontBumpFast).toFixed(2)), 0.55, 1.6),
    frontReboundSlow: clamp(Number(asFiniteNumber(raw.frontReboundSlow, base.frontReboundSlow).toFixed(2)), 0.55, 1.6),
    frontReboundFast: clamp(Number(asFiniteNumber(raw.frontReboundFast, base.frontReboundFast).toFixed(2)), 0.55, 1.6),
    rearBumpSlow: clamp(Number(asFiniteNumber(raw.rearBumpSlow, base.rearBumpSlow).toFixed(2)), 0.55, 1.6),
    rearBumpFast: clamp(Number(asFiniteNumber(raw.rearBumpFast, base.rearBumpFast).toFixed(2)), 0.55, 1.6),
    rearReboundSlow: clamp(Number(asFiniteNumber(raw.rearReboundSlow, base.rearReboundSlow).toFixed(2)), 0.55, 1.6),
    rearReboundFast: clamp(Number(asFiniteNumber(raw.rearReboundFast, base.rearReboundFast).toFixed(2)), 0.55, 1.6),
    frontCamberDeg: clamp(Number(asFiniteNumber(raw.frontCamberDeg, base.frontCamberDeg).toFixed(1)), -4.2, -0.8),
    rearCamberDeg: clamp(Number(asFiniteNumber(raw.rearCamberDeg, base.rearCamberDeg).toFixed(1)), -3.8, -0.5),
    frontToeDeg: clamp(Number(asFiniteNumber(raw.frontToeDeg, base.frontToeDeg).toFixed(2)), -0.4, 0.4),
    rearToeDeg: clamp(Number(asFiniteNumber(raw.rearToeDeg, base.rearToeDeg).toFixed(2)), -0.2, 0.5),
    casterDeg: clamp(Number(asFiniteNumber(raw.casterDeg, base.casterDeg).toFixed(1)), 6, 15),
    diffPreloadNm: clamp(Math.round(asFiniteNumber(raw.diffPreloadNm, base.diffPreloadNm)), 20, 300),
    diffPowerLock: clamp(Number(asFiniteNumber(raw.diffPowerLock, base.diffPowerLock).toFixed(2)), 0.25, 0.95),
    diffCoastLock: clamp(Number(asFiniteNumber(raw.diffCoastLock, base.diffCoastLock).toFixed(2)), 0.15, 0.85),
    steeringRatio: clamp(Number(asFiniteNumber(raw.steeringRatio, base.steeringRatio).toFixed(1)), 10, 18),
    frontBrakeBias: clamp(Number(asFiniteNumber(raw.frontBrakeBias, base.frontBrakeBias).toFixed(3)), 0.48, 0.68),
    maxBrakeTorqueNm: clamp(Math.round(asFiniteNumber(raw.maxBrakeTorqueNm, base.maxBrakeTorqueNm)), 2500, 12e3),
    brakePadCompound: clampedPad,
    brakeDuctFront: clamp(Math.round(asFiniteNumber(raw.brakeDuctFront, base.brakeDuctFront)), 0, 6),
    brakeDuctRear: clamp(Math.round(asFiniteNumber(raw.brakeDuctRear, base.brakeDuctRear)), 0, 6),
    tireCompound: VALID_COMPOUNDS.has(raw.tireCompound) ? raw.tireCompound : base.tireCompound,
    tirePressureBarFront: clamp(Number(asFiniteNumber(raw.tirePressureBarFront, base.tirePressureBarFront).toFixed(2)), 1.4, 2.2),
    tirePressureBarRear: clamp(Number(asFiniteNumber(raw.tirePressureBarRear, base.tirePressureBarRear).toFixed(2)), 1.4, 2.2),
    tcLevel: clamp(Math.round(asFiniteNumber(raw.tcLevel, base.tcLevel)), 0, 10),
    tcCutLevel: clamp(Math.round(asFiniteNumber(raw.tcCutLevel, base.tcCutLevel)), 0, 10),
    absLevel,
    absEnabled,
    ecuMap: VALID_ECU_MAPS.has(raw.ecuMap) ? raw.ecuMap : base.ecuMap,
    espGain: clamp(Number(asFiniteNumber(raw.espGain, base.espGain).toFixed(2)), 0, 1),
    counterSteerGain: clamp(Number(asFiniteNumber(raw.counterSteerGain, base.counterSteerGain).toFixed(2)), 0, 1),
    highSpeedLockFraction: clamp(Number(asFiniteNumber(raw.highSpeedLockFraction, base.highSpeedLockFraction).toFixed(2)), 0.25, 0.55),
    fuelLoadL: clamp(Math.round(asFiniteNumber(raw.fuelLoadL, base.fuelLoadL)), 5, 110)
  };
}
function validateSetupPresetName(rawName) {
  const cleanName = String(rawName ?? "").trim().replace(/\s+/g, " ");
  if (cleanName.length < 2) {
    return { valid: false, reason: "Setup name must be at least 2 characters." };
  }
  if (cleanName.length > 32) {
    return { valid: false, reason: "Setup name must be 32 characters or fewer." };
  }
  if (!/^[a-zA-Z0-9 _\-().+/#]+$/.test(cleanName)) {
    return {
      valid: false,
      reason: "Use letters, numbers, spaces, or _ - ( ) . + / # only."
    };
  }
  const profanityCheck = isProfaneOrBanned(cleanName);
  if (profanityCheck.isBanned) {
    return {
      valid: false,
      reason: profanityCheck.reason || "Setup name violates content moderation policy."
    };
  }
  return { valid: true, cleanName };
}

// src/common/auth/social-types.ts
var COSMETIC_CATALOG = [
  { id: "banner_obsidian", kind: "banner", name: "Obsidian Works", description: "The original Full of Water garage banner.", rarity: "starter", glyph: "FOW", accent: "#f8fafc", background: "linear-gradient(135deg, #18181b 0%, #09090b 58%, #27272a 100%)", source: "starter" },
  { id: "banner_carbon", kind: "banner", name: "Carbon Works", description: "Woven carbon with a precision red edge.", rarity: "common", glyph: "CARBON", accent: "#f87171", background: "repeating-linear-gradient(135deg, rgba(255,255,255,.035) 0 2px, transparent 2px 7px), linear-gradient(120deg, #111827, #09090b 65%, #7f1d1d)", source: "shop", price: { currency: "credits", amount: 800 } },
  { id: "banner_aurora", kind: "banner", name: "Aurora Night", description: "A cold alpine sky with violet light.", rarity: "rare", glyph: "AURORA", accent: "#c4b5fd", background: "linear-gradient(125deg, #020617 0%, #172554 42%, #4c1d95 72%, #0f766e 120%)", source: "shop", price: { currency: "credits", amount: 1400 } },
  { id: "banner_sunset", kind: "banner", name: "Eifel Sunset", description: "Golden-hour warmth over the Eifel forest.", rarity: "epic", glyph: "EIFEL", accent: "#fbbf24", background: "linear-gradient(125deg, #451a03 0%, #9a3412 38%, #f59e0b 62%, #1e293b 63%, #020617 100%)", source: "shop", price: { currency: "credits", amount: 2200 } },
  { id: "banner_member_gold", kind: "banner", name: "Members Gold", description: "Reserved for active annual members.", rarity: "member", glyph: "MEMBER", accent: "#fde68a", background: "linear-gradient(125deg, #111827 0%, #422006 45%, #a16207 72%, #18181b 100%)", source: "membership" },
  { id: "icon_helmet", kind: "icon", name: "Helmet", description: "Ready for the first session.", rarity: "starter", glyph: "H", accent: "#38bdf8", background: "linear-gradient(145deg, #0c4a6e, #082f49)", source: "starter" },
  { id: "icon_steering", kind: "icon", name: "Steering Wheel", description: "Built for mechanical grip.", rarity: "common", glyph: "SW", accent: "#f8fafc", background: "linear-gradient(145deg, #3f3f46, #18181b)", source: "shop", price: { currency: "credits", amount: 500 } },
  { id: "icon_wing", kind: "icon", name: "Rear Wing", description: "Downforce, distilled.", rarity: "rare", glyph: "RW", accent: "#f87171", background: "linear-gradient(145deg, #7f1d1d, #18181b)", source: "shop", price: { currency: "credits", amount: 1e3 } },
  { id: "icon_trophy", kind: "icon", name: "Trophy", description: "A symbol of verified pace.", rarity: "epic", glyph: "T", accent: "#fbbf24", background: "linear-gradient(145deg, #78350f, #451a03)", source: "shop", price: { currency: "tokens", amount: 350 } },
  { id: "icon_crown", kind: "icon", name: "Champion Crown", description: "A legendary member statement.", rarity: "legendary", glyph: "C", accent: "#fde047", background: "linear-gradient(145deg, #854d0e, #422006 60%, #020617)", source: "shop", price: { currency: "tokens", amount: 900 } },
  { id: "badge_rookie", kind: "badge", name: "Rookie License", description: "Every racing story starts somewhere.", rarity: "starter", glyph: "R", accent: "#94a3b8", background: "linear-gradient(145deg, #334155, #0f172a)", source: "starter" },
  { id: "badge_first_lap", kind: "badge", name: "First Flying Lap", description: "Complete your first valid lap.", rarity: "common", glyph: "L1", accent: "#34d399", background: "linear-gradient(145deg, #065f46, #022c22)", source: "achievement", achievementKey: "first_lap" },
  { id: "badge_clean_10", kind: "badge", name: "Clean Operator", description: "Complete 10 clean laps.", rarity: "rare", glyph: "10", accent: "#38bdf8", background: "linear-gradient(145deg, #075985, #082f49)", source: "achievement", achievementKey: "clean_10" },
  { id: "badge_distance_100", kind: "badge", name: "Eifel Regular", description: "Drive 100 km in total.", rarity: "rare", glyph: "100", accent: "#a3e635", background: "linear-gradient(145deg, #3f6212, #1a2e05)", source: "achievement", achievementKey: "distance_100" },
  { id: "badge_personal_best", kind: "badge", name: "Personal Best", description: "Set your first verified personal best.", rarity: "epic", glyph: "PB", accent: "#c4b5fd", background: "linear-gradient(145deg, #5b21b6, #2e1065)", source: "achievement", achievementKey: "personal_best" },
  { id: "badge_world_record", kind: "badge", name: "World Record", description: "Top a verified global leaderboard.", rarity: "legendary", glyph: "WR", accent: "#fbbf24", background: "linear-gradient(145deg, #92400e, #451a03)", source: "achievement", achievementKey: "world_record" },
  { id: "badge_annual_2026", kind: "badge", name: "Annual Member 2026", description: "Awarded for an active 2026 membership.", rarity: "member", glyph: "26", accent: "#fde68a", background: "linear-gradient(145deg, #a16207, #422006)", source: "membership", membershipYear: 2026 }
];
var COSMETICS_BY_ID = new Map(COSMETIC_CATALOG.map((item) => [item.id, item]));
function getCosmetic(id) {
  return id ? COSMETICS_BY_ID.get(id) : void 0;
}

// src/server/db/driver-database.ts
var MAX_CREDITED_DISTANCE_KM_PER_REQUEST = 5;
var SIGNAL_STALE_PEER_MS = 65e3;
var VALID_SIGNAL_STAGES = /* @__PURE__ */ new Set(["lobby", "paddock", "qualifying", "race"]);
function resolveSessionSecret() {
  const explicit = process.env.SESSION_SECRET?.trim();
  if (explicit) return explicit;
  const seed = [
    process.env.VERCEL_PROJECT_ID || "",
    process.env.VERCEL_PROJECT_PRODUCTION_URL || "",
    process.env.VERCEL_GIT_REPO_ID || "",
    process.env.VERCEL_ORG_ID || "",
    "fow-local-dev-session-secret-v1"
  ].join("|");
  return crypto.createHash("sha256").update(`${seed}|fow-session-hmac-v2`).digest("hex");
}
function normalizeClassKey(vehicleClass) {
  const clean = (vehicleClass || "GTE").trim().toLowerCase();
  return clean || "gte";
}
function formatLapTime(ms) {
  if (ms <= 0 || !isFinite(ms)) return "--:--.---";
  const totalSeconds = ms / 1e3;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.floor(totalSeconds % 60);
  const millis = Math.floor(ms % 1e3);
  return `${minutes}:${seconds.toString().padStart(2, "0")}.${millis.toString().padStart(3, "0")}`;
}
var DriverDatabase = class {
  users = /* @__PURE__ */ new Map();
  // id -> user
  tagToUserId = /* @__PURE__ */ new Map();
  // lowercase tag -> id
  emailToUserId = /* @__PURE__ */ new Map();
  // lowercase email -> id
  passwords = /* @__PURE__ */ new Map();
  // userId -> password_hash
  sessions = /* @__PURE__ */ new Map();
  // sessionToken -> userId
  profiles = /* @__PURE__ */ new Map();
  // userId -> profile
  stats = /* @__PURE__ */ new Map();
  // userId -> stats
  personalRecords = /* @__PURE__ */ new Map();
  // userId -> records
  // Leaderboards: circuitId -> LeaderboardEntry[]
  leaderboards = /* @__PURE__ */ new Map();
  // World Record Ghost Trajectories: key `${circuitId}_${vehicleClass}_${weather}` -> GhostKeyframePayload[]
  wrGhosts = /* @__PURE__ */ new Map();
  // Per-entry Top-20 Ghost Trajectories (per circuit + canonical class): key `${circuitId}::${entryId}` -> GhostKeyframePayload[]
  entryGhosts = /* @__PURE__ */ new Map();
  wallets = /* @__PURE__ */ new Map();
  ledgers = /* @__PURE__ */ new Map();
  inventories = /* @__PURE__ */ new Map();
  loadouts = /* @__PURE__ */ new Map();
  memberships = /* @__PURE__ */ new Map();
  chatMessages = [];
  auditLogs = [];
  chatMutes = /* @__PURE__ */ new Map();
  testOrders = /* @__PURE__ */ new Map();
  carSetups = /* @__PURE__ */ new Map();
  // userId -> presets
  chatLastSentAt = /* @__PURE__ */ new Map();
  // Pairing tokens: pairToken -> SessionPairingToken
  pairingTokens = /* @__PURE__ */ new Map();
  // Email verification OTP codes: email -> { code, expiresAt }
  emailVerificationCodes = /* @__PURE__ */ new Map();
  // Emergency Phase II-A: Serverless WebRTC signaling rooms
  signalRooms = /* @__PURE__ */ new Map();
  // Emergency Phase II-A: Serverless WebRTC Phone-to-Desktop pairing signaling
  pairSignals = /* @__PURE__ */ new Map();
  // Authorized short tags (2 or 3 letters) approved by developer
  authorizedShortTags = /* @__PURE__ */ new Set(["le"]);
  deletedUserIds = /* @__PURE__ */ new Set();
  bannedUsers = /* @__PURE__ */ new Map();
  revokedTokens = /* @__PURE__ */ new Set();
  sessionSecret = resolveSessionSecret();
  hashPassword(password) {
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = crypto.scryptSync(password, salt, 64).toString("hex");
    return `scrypt$${salt}$${hash}`;
  }
  verifyPassword(password, stored) {
    if (stored.startsWith("scrypt$")) {
      const [, salt, expectedHex] = stored.split("$");
      if (!salt || !expectedHex) return false;
      const expected2 = Buffer.from(expectedHex, "hex");
      const actual2 = crypto.scryptSync(password, salt, expected2.length);
      return expected2.length === actual2.length && crypto.timingSafeEqual(expected2, actual2);
    }
    const expected = Buffer.from(stored);
    const actual = Buffer.from(password);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  }
  migratePasswordHashes() {
    let changed = false;
    for (const [userId, stored] of this.passwords.entries()) {
      if (!stored.startsWith("scrypt$")) {
        this.passwords.set(userId, this.hashPassword(stored));
        changed = true;
      }
    }
    if (changed) this.saveToDisk();
  }
  createSignedSessionToken(account) {
    const rand = Math.random().toString(36).substring(2, 10);
    const payload = Buffer.from(
      JSON.stringify({
        id: account.id,
        driverTag: account.driverTag,
        displayName: account.displayName,
        email: account.email,
        countryCode: account.countryCode,
        avatarColor: account.avatarColor,
        preferredUnits: account.preferredUnits,
        isGuest: account.isGuest,
        isDeveloper: Boolean(account.isDeveloper),
        createdAt: account.createdAt
      }),
      "utf-8"
    ).toString("base64url");
    const sig = crypto.createHmac("sha256", this.sessionSecret).update(payload).digest("base64url").slice(0, 22);
    return `tok_${account.id}_${rand}.${payload}.${sig}`;
  }
  verifyAndExtractTokenAccount(token) {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [, payload, sig] = parts;
    if (!payload || !sig) return null;
    const expectedSig = crypto.createHmac("sha256", this.sessionSecret).update(payload).digest("base64url").slice(0, 22);
    if (sig.length !== expectedSig.length) return null;
    try {
      const match = crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig));
      if (!match) return null;
      const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf-8"));
      if (!parsed || !parsed.id || !parsed.driverTag) return null;
      return parsed;
    } catch {
      return null;
    }
  }
  persistPath = null;
  enablePersistence = false;
  constructor(options) {
    if (options && options.enablePersistence === true) {
      this.enablePersistence = true;
      if (options.persistPath) {
        this.persistPath = options.persistPath;
      } else {
        const rootDir = typeof process !== "undefined" && process.cwd ? process.cwd() : ".";
        this.persistPath = path.resolve(rootDir, "data/driver-database.json");
      }
      this.loadFromDisk();
    } else {
      this.enablePersistence = false;
    }
  }
  serializeState() {
    return {
      version: 4,
      users: Array.from(this.users.entries()),
      passwords: Array.from(this.passwords.entries()),
      sessions: Array.from(this.sessions.entries()),
      profiles: Array.from(this.profiles.entries()),
      stats: Array.from(this.stats.entries()),
      personalRecords: Array.from(this.personalRecords.entries()),
      leaderboards: Array.from(this.leaderboards.entries()),
      wrGhosts: Array.from(this.wrGhosts.entries()),
      entryGhosts: Array.from(this.entryGhosts.entries()),
      wallets: Array.from(this.wallets.entries()),
      ledgers: Array.from(this.ledgers.entries()),
      inventories: Array.from(this.inventories.entries()),
      loadouts: Array.from(this.loadouts.entries()),
      memberships: Array.from(this.memberships.entries()),
      chatMessages: this.chatMessages,
      auditLogs: this.auditLogs,
      chatMutes: Array.from(this.chatMutes.entries()),
      testOrders: Array.from(this.testOrders.entries()),
      carSetups: Array.from(this.carSetups.entries()),
      authorizedShortTags: Array.from(this.authorizedShortTags),
      deletedUserIds: Array.from(this.deletedUserIds),
      bannedUsers: Array.from(this.bannedUsers.entries())
    };
  }
  exportSharedAccountSnapshot() {
    return {
      version: 1,
      updatedAt: Date.now(),
      users: Array.from(this.users.entries()),
      passwords: Array.from(this.passwords.entries()),
      profiles: Array.from(this.profiles.entries()),
      stats: Array.from(this.stats.entries()),
      personalRecords: Array.from(this.personalRecords.entries()),
      wallets: Array.from(this.wallets.entries()),
      ledgers: Array.from(this.ledgers.entries()),
      inventories: Array.from(this.inventories.entries()),
      loadouts: Array.from(this.loadouts.entries()),
      memberships: Array.from(this.memberships.entries()),
      chatMessages: this.chatMessages.slice(-1e3),
      auditLogs: this.auditLogs.slice(0, 500),
      chatMutes: Array.from(this.chatMutes.entries()),
      authorizedShortTags: Array.from(this.authorizedShortTags),
      deletedUserIds: Array.from(this.deletedUserIds),
      bannedUsers: Array.from(this.bannedUsers.entries())
    };
  }
  hydrateSharedAccountSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== "object") return;
    if (Array.isArray(snapshot.deletedUserIds)) {
      for (const id of snapshot.deletedUserIds) {
        if (typeof id === "string" && id) {
          this.deletedUserIds.add(id);
          const u = this.users.get(id);
          if (u) {
            this.tagToUserId.delete(u.driverTag.trim().toLowerCase());
            if (!u.isGuest && u.email) this.emailToUserId.delete(u.email.trim().toLowerCase());
            this.users.delete(id);
            this.profiles.delete(id);
            this.stats.delete(id);
            this.passwords.delete(id);
            this.personalRecords.delete(id);
          }
        }
      }
    }
    if (Array.isArray(snapshot.bannedUsers)) {
      for (const [id, info] of snapshot.bannedUsers) {
        if (id && info && typeof info.reason === "string") {
          this.bannedUsers.set(id, info);
        }
      }
    }
    if (Array.isArray(snapshot.users)) {
      for (const [id, user] of snapshot.users) {
        if (!id || !user || this.deletedUserIds.has(id)) continue;
        if (!this.users.has(id)) {
          this.users.set(id, user);
          if (user.driverTag) this.tagToUserId.set(String(user.driverTag).trim().toLowerCase(), id);
          if (user.email && !user.isGuest) this.emailToUserId.set(String(user.email).trim().toLowerCase(), id);
        }
      }
    }
    if (Array.isArray(snapshot.passwords)) {
      for (const [id, hash] of snapshot.passwords) {
        if (!this.deletedUserIds.has(id) && !this.passwords.has(id)) this.passwords.set(id, hash);
      }
    }
    if (Array.isArray(snapshot.profiles)) {
      for (const [id, profile] of snapshot.profiles) {
        if (!this.deletedUserIds.has(id) && !this.profiles.has(id)) this.profiles.set(id, profile);
      }
    }
    if (Array.isArray(snapshot.stats)) {
      for (const [id, st] of snapshot.stats) {
        if (!this.deletedUserIds.has(id) && !this.stats.has(id)) this.stats.set(id, st);
      }
    }
    if (Array.isArray(snapshot.personalRecords)) {
      for (const [id, recs] of snapshot.personalRecords) {
        if (!this.deletedUserIds.has(id) && !this.personalRecords.has(id)) this.personalRecords.set(id, recs);
      }
    }
    if (Array.isArray(snapshot.wallets)) {
      for (const [id, wallet] of snapshot.wallets) {
        if (!this.deletedUserIds.has(id) && !this.wallets.has(id)) this.wallets.set(id, wallet);
      }
    }
    if (Array.isArray(snapshot.ledgers)) {
      for (const [id, ledger] of snapshot.ledgers) {
        if (!this.deletedUserIds.has(id) && !this.ledgers.has(id)) this.ledgers.set(id, ledger);
      }
    }
    if (Array.isArray(snapshot.inventories)) {
      for (const [id, inv] of snapshot.inventories) {
        if (!this.deletedUserIds.has(id) && !this.inventories.has(id)) this.inventories.set(id, inv);
      }
    }
    if (Array.isArray(snapshot.loadouts)) {
      for (const [id, loadout] of snapshot.loadouts) {
        if (!this.deletedUserIds.has(id) && !this.loadouts.has(id)) this.loadouts.set(id, loadout);
      }
    }
    if (Array.isArray(snapshot.memberships)) {
      for (const [id, mem] of snapshot.memberships) {
        if (!this.deletedUserIds.has(id) && !this.memberships.has(id)) this.memberships.set(id, mem);
      }
    }
    if (Array.isArray(snapshot.chatMutes)) {
      for (const [id, until] of snapshot.chatMutes) {
        if (!this.deletedUserIds.has(id) && !this.chatMutes.has(id)) this.chatMutes.set(id, until);
      }
    }
    if (Array.isArray(snapshot.chatMessages) && snapshot.chatMessages.length > 0) {
      const byId = /* @__PURE__ */ new Map();
      for (const msg of [...snapshot.chatMessages, ...this.chatMessages]) {
        if (msg?.id) byId.set(msg.id, msg);
      }
      this.chatMessages = Array.from(byId.values()).sort((a, b) => a.createdAt - b.createdAt).slice(-1e3);
    }
    if (Array.isArray(snapshot.auditLogs) && snapshot.auditLogs.length > 0) {
      const byId = /* @__PURE__ */ new Map();
      for (const entry of [...snapshot.auditLogs, ...this.auditLogs]) {
        if (entry?.id) byId.set(entry.id, entry);
      }
      this.auditLogs = Array.from(byId.values()).sort((a, b) => b.createdAt - a.createdAt).slice(0, 500);
    }
    if (Array.isArray(snapshot.authorizedShortTags)) {
      for (const tag of snapshot.authorizedShortTags) {
        if (typeof tag === "string" && tag.trim()) this.authorizedShortTags.add(tag.trim().toLowerCase());
      }
    }
  }
  saveToDisk() {
    if (!this.enablePersistence || !this.persistPath) return;
    try {
      const data = this.serializeState();
      const dir = path.dirname(this.persistPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(this.persistPath, JSON.stringify(data, null, 2), "utf-8");
    } catch (err) {
      if (this.persistPath !== "/tmp/fullofwater-driver-database.json") {
        try {
          this.persistPath = "/tmp/fullofwater-driver-database.json";
          fs.writeFileSync(this.persistPath, JSON.stringify(this.serializeState(), null, 2), "utf-8");
        } catch {
        }
      }
    }
  }
  loadFromDisk() {
    if (!this.enablePersistence || !this.persistPath) return;
    try {
      let targetPath = this.persistPath;
      if (!fs.existsSync(targetPath)) {
        const tmpPath = "/tmp/fullofwater-driver-database.json";
        if (fs.existsSync(tmpPath)) {
          targetPath = tmpPath;
        } else {
          return;
        }
      }
      const raw = fs.readFileSync(targetPath, "utf-8");
      if (!raw) return;
      const data = JSON.parse(raw);
      if (Array.isArray(data.users)) {
        this.users = new Map(data.users);
        this.tagToUserId.clear();
        this.emailToUserId.clear();
        for (const [id, user] of this.users.entries()) {
          if (user.driverTag) {
            this.tagToUserId.set(user.driverTag.trim().toLowerCase(), id);
          }
          if (user.email && !user.isGuest) {
            this.emailToUserId.set(user.email.trim().toLowerCase(), id);
          }
        }
      }
      if (Array.isArray(data.passwords)) {
        this.passwords = new Map(data.passwords);
      }
      if (Array.isArray(data.sessions)) {
        this.sessions = new Map(data.sessions);
      }
      if (Array.isArray(data.profiles)) {
        this.profiles = new Map(data.profiles);
      }
      if (Array.isArray(data.stats)) {
        this.stats = new Map(data.stats);
      }
      if (Array.isArray(data.personalRecords)) {
        this.personalRecords = new Map(data.personalRecords);
      }
      if (Array.isArray(data.leaderboards)) {
        this.leaderboards = new Map(data.leaderboards);
      }
      if (Array.isArray(data.wrGhosts)) {
        this.wrGhosts = new Map(data.wrGhosts);
      }
      if (Array.isArray(data.entryGhosts)) {
        this.entryGhosts = new Map(data.entryGhosts);
      }
      if (Array.isArray(data.wallets)) {
        this.wallets = new Map(data.wallets);
      }
      if (Array.isArray(data.ledgers)) {
        this.ledgers = new Map(data.ledgers);
      }
      if (Array.isArray(data.inventories)) {
        this.inventories = new Map(data.inventories);
      }
      if (Array.isArray(data.loadouts)) {
        this.loadouts = new Map(data.loadouts);
      }
      if (Array.isArray(data.memberships)) {
        this.memberships = new Map(data.memberships);
      }
      if (Array.isArray(data.chatMessages)) {
        this.chatMessages = data.chatMessages;
      }
      if (Array.isArray(data.auditLogs)) {
        this.auditLogs = data.auditLogs;
      }
      if (Array.isArray(data.chatMutes)) {
        this.chatMutes = new Map(data.chatMutes);
      }
      if (Array.isArray(data.testOrders)) {
        this.testOrders = new Map(data.testOrders);
      }
      if (Array.isArray(data.carSetups)) {
        this.carSetups = new Map(data.carSetups);
      }
      if (Array.isArray(data.authorizedShortTags)) {
        for (const tag of data.authorizedShortTags) {
          this.authorizedShortTags.add(tag.trim().toLowerCase());
        }
      }
      if (Array.isArray(data.deletedUserIds)) {
        this.deletedUserIds = new Set(data.deletedUserIds.filter((id) => typeof id === "string"));
      }
      if (Array.isArray(data.bannedUsers)) {
        this.bannedUsers = new Map(data.bannedUsers);
      }
      this.migratePasswordHashes();
      this.migrateSectorLayouts();
      for (const userId of this.users.keys()) {
        this.ensureSocialState(userId);
      }
      this.saveToDisk();
    } catch (err) {
      console.warn("[DriverDatabase] Error reading persisted state:", err);
    }
  }
  migrateSectorLayouts() {
    let changed = false;
    const migrate = (record) => {
      const circuitId = String(record.circuitId || "").toLowerCase();
      const expectedCount = CIRCUIT_HOMOLOGATION[circuitId]?.sectorCount ?? -1;
      const splits = record.sectorSplitsMs;
      const isValid = Array.isArray(splits) && splits.length === expectedCount && splits.every((value) => Number.isFinite(value) && value > 0);
      if (record.sectorLayoutVersion !== SECTOR_LAYOUT_VERSION || !isValid) {
        record.sectorSplitsMs = isValid ? [...splits] : [];
        record.sectorLayoutVersion = SECTOR_LAYOUT_VERSION;
        changed = true;
      }
    };
    for (const records of this.personalRecords.values()) {
      records.forEach(migrate);
    }
    for (const entries of this.leaderboards.values()) {
      entries.forEach(migrate);
    }
    if (changed) this.saveToDisk();
  }
  deleteSession(token) {
    const cleanToken = (token || "").trim();
    if (!cleanToken) return false;
    this.revokedTokens.add(cleanToken);
    const removed = this.sessions.delete(cleanToken);
    if (removed) {
      this.saveToDisk();
    }
    return removed;
  }
  /**
   * Grants authorization for a 2-character or 3-character driver tag.
   * Only callable by the developer (hzguo117@gmail.com).
   */
  grantShortTagAccess(tag, authorizedByEmail) {
    const callerEmail = (authorizedByEmail || "").trim().toLowerCase();
    if (callerEmail !== DEVELOPER_EMAIL.toLowerCase()) {
      return {
        success: false,
        message: `Unauthorized. Only developer (${DEVELOPER_EMAIL}) can grant 2-letter or 3-letter tags.`
      };
    }
    const cleanTag = (tag || "").trim().toLowerCase();
    if (cleanTag.length < 2 || cleanTag.length > 3) {
      return { success: false, message: "Tag must be 2 or 3 characters long to grant short tag access." };
    }
    this.authorizedShortTags.add(cleanTag);
    this.saveToDisk();
    return { success: true, message: `Short tag "${cleanTag.toUpperCase()}" granted authorization.` };
  }
  // ==========================================
  // EMAIL VERIFICATION CODES (PASSWORDLESS / 2FA)
  // ==========================================
  sendVerificationCode(email) {
    const cleanEmail = (email || "").trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes("@")) {
      return { success: false, message: "Please provide a valid email address." };
    }
    if (process.env.NODE_ENV === "production") {
      return {
        success: false,
        message: "Email verification is not configured in production. Please use a password."
      };
    }
    const code = Math.floor(1e5 + Math.random() * 9e5).toString();
    const expiresAt = Date.now() + 10 * 60 * 1e3;
    this.emailVerificationCodes.set(cleanEmail, { code, expiresAt });
    return {
      success: true,
      code,
      message: `Development verification code for ${cleanEmail}: ${code}`
    };
  }
  verifyEmail(email, code) {
    const cleanEmail = (email || "").trim().toLowerCase();
    const cleanCode = (code || "").trim();
    if (!cleanCode) return false;
    const stored = this.emailVerificationCodes.get(cleanEmail);
    if (!stored) return false;
    if (Date.now() > stored.expiresAt) {
      this.emailVerificationCodes.delete(cleanEmail);
      return false;
    }
    const match = stored.code === cleanCode;
    if (match) {
      this.emailVerificationCodes.delete(cleanEmail);
    }
    return match;
  }
  // ==========================================
  // COMMUNITY, CUSTOMIZATION, ECONOMY & ADMIN
  // ==========================================
  ensureSocialState(userId) {
    if (!this.users.has(userId)) return;
    if (!this.wallets.has(userId)) this.wallets.set(userId, { credits: 0, tokens: 0 });
    if (!this.ledgers.has(userId)) this.ledgers.set(userId, []);
    if (!this.inventories.has(userId)) {
      const starters = COSMETIC_CATALOG.filter((item) => item.source === "starter").map((item) => ({
        cosmeticId: item.id,
        acquiredAt: Date.now(),
        source: item.source
      }));
      this.inventories.set(userId, starters);
    }
    if (!this.loadouts.has(userId)) {
      this.loadouts.set(userId, { bannerId: "banner_obsidian", iconId: "icon_helmet", badgeIds: ["badge_rookie"] });
    }
    const membership = this.getActiveMembership(userId);
    if (membership) {
      this.grantCosmetic(userId, membership.badgeId, "membership", membership.expiresAt);
      this.grantCosmetic(userId, "banner_member_gold", "membership", membership.expiresAt);
    }
    const loadout = this.loadouts.get(userId);
    if (loadout) this.loadouts.set(userId, this.sanitizeLoadout(userId, loadout));
  }
  getActiveMembership(userId) {
    const membership = this.memberships.get(userId);
    return membership && membership.expiresAt > Date.now() ? membership : null;
  }
  getOwnedCosmetic(userId, cosmeticId) {
    const now = Date.now();
    return this.inventories.get(userId)?.find((item) => item.cosmeticId === cosmeticId && (!item.expiresAt || item.expiresAt > now));
  }
  grantCosmetic(userId, cosmeticId, source, expiresAt) {
    const definition = getCosmetic(cosmeticId);
    if (!definition) return false;
    const inventory = this.inventories.get(userId) || [];
    const existing = inventory.find((item) => item.cosmeticId === cosmeticId);
    if (existing && (!existing.expiresAt || existing.expiresAt > Date.now())) {
      if (expiresAt && (!existing.expiresAt || existing.expiresAt < expiresAt)) {
        existing.expiresAt = expiresAt;
        this.inventories.set(userId, inventory);
        return true;
      }
      return false;
    }
    const next = inventory.filter((item) => item.cosmeticId !== cosmeticId);
    next.push({ cosmeticId, acquiredAt: Date.now(), source, ...expiresAt ? { expiresAt } : {} });
    this.inventories.set(userId, next);
    return true;
  }
  sanitizeLoadout(userId, candidate) {
    const ownsActive = (id, kind) => Boolean(id && getCosmetic(id)?.kind === kind && this.getOwnedCosmetic(userId, id));
    const badgeIds = Array.isArray(candidate.badgeIds) ? candidate.badgeIds.filter((id, index, list) => ownsActive(id, "badge") && list.indexOf(id) === index).slice(0, 3) : [];
    return {
      bannerId: ownsActive(candidate.bannerId, "banner") ? candidate.bannerId : "banner_obsidian",
      iconId: ownsActive(candidate.iconId, "icon") ? candidate.iconId : "icon_helmet",
      badgeIds: badgeIds.length > 0 ? badgeIds : ["badge_rookie"]
    };
  }
  addCurrency(userId, currency, amount, reason, reference) {
    this.ensureSocialState(userId);
    const wallet = this.wallets.get(userId);
    if (!wallet || !Number.isFinite(amount)) return null;
    const rounded = Math.trunc(amount);
    const nextBalance = wallet[currency] + rounded;
    if (nextBalance < 0) return null;
    wallet[currency] = nextBalance;
    const entry = {
      id: crypto.randomUUID(),
      userId,
      currency,
      amount: rounded,
      balanceAfter: nextBalance,
      reason,
      reference,
      createdAt: Date.now()
    };
    const ledger = this.ledgers.get(userId) || [];
    ledger.unshift(entry);
    this.ledgers.set(userId, ledger.slice(0, 100));
    return entry;
  }
  refreshAchievementBadges(userId) {
    const stats = this.stats.get(userId);
    const records = this.personalRecords.get(userId) || [];
    const account = this.users.get(userId);
    const isWorldRecord = account ? Array.from(this.leaderboards.values()).some(
      (board) => board.some((entry) => entry.rank === 1 && (entry.userId === userId || entry.id.startsWith(`${userId}_`) || entry.driverTag.toLowerCase() === account.driverTag.toLowerCase()))
    ) : false;
    if (stats && stats.totalLapsCompleted >= 1) this.grantCosmetic(userId, "badge_first_lap", "achievement");
    if (stats && stats.cleanLapsCompleted >= 10) this.grantCosmetic(userId, "badge_clean_10", "achievement");
    if (stats && stats.totalDistanceKm >= 100) this.grantCosmetic(userId, "badge_distance_100", "achievement");
    if (records.length > 0) this.grantCosmetic(userId, "badge_personal_best", "achievement");
    if (isWorldRecord) this.grantCosmetic(userId, "badge_world_record", "achievement");
  }
  requireDeveloper(userId) {
    return this.users.get(userId)?.isDeveloper === true;
  }
  recordAudit(adminUserId, action, targetType, targetId, reason, metadata) {
    const admin = this.users.get(adminUserId);
    if (!admin) return;
    this.auditLogs.unshift({
      id: crypto.randomUUID(),
      actorUserId: adminUserId,
      actorTag: admin.driverTag,
      action,
      targetType,
      targetId,
      reason,
      metadata,
      createdAt: Date.now()
    });
    this.auditLogs = this.auditLogs.slice(0, 500);
  }
  getSocialAccountState(userId) {
    if (!this.users.has(userId)) return null;
    this.ensureSocialState(userId);
    const loadout = this.loadouts.get(userId) || { bannerId: null, iconId: null, badgeIds: [] };
    return {
      wallet: { ...this.wallets.get(userId) || { credits: 0, tokens: 0 } },
      inventory: (this.inventories.get(userId) || []).filter((item) => !item.expiresAt || item.expiresAt > Date.now()),
      loadout: this.sanitizeLoadout(userId, loadout),
      membership: this.getActiveMembership(userId),
      ledger: (this.ledgers.get(userId) || []).slice(0, 20)
    };
  }
  updateCustomization(userId, input) {
    this.ensureSocialState(userId);
    const current = this.loadouts.get(userId) || { bannerId: null, iconId: null, badgeIds: [] };
    const next = this.sanitizeLoadout(userId, {
      bannerId: input.bannerId !== void 0 ? input.bannerId : current.bannerId,
      iconId: input.iconId !== void 0 ? input.iconId : current.iconId,
      badgeIds: input.badgeIds !== void 0 ? input.badgeIds : current.badgeIds
    });
    this.loadouts.set(userId, next);
    this.saveToDisk();
    return this.getSocialAccountState(userId);
  }
  purchaseCosmetic(userId, cosmeticId) {
    const definition = COSMETICS_BY_ID.get(cosmeticId);
    if (!definition || definition.source !== "shop" || !definition.price) {
      return { success: false, message: "This item is not available in the shop." };
    }
    if (this.getOwnedCosmetic(userId, cosmeticId)) {
      return { success: false, message: "You already own this item." };
    }
    const payment = this.addCurrency(userId, definition.price.currency, -definition.price.amount, "purchase", cosmeticId);
    if (!payment) return { success: false, message: "Insufficient balance." };
    this.grantCosmetic(userId, cosmeticId, "shop");
    this.saveToDisk();
    return { success: true, social: this.getSocialAccountState(userId) || void 0 };
  }
  extendMembership(userId, days) {
    const now = Date.now();
    const current = this.getActiveMembership(userId);
    const startedAt = current?.startedAt || now;
    const base = current?.expiresAt || now;
    const expiresAt = base + Math.max(1, Math.trunc(days)) * 24 * 60 * 60 * 1e3;
    const badgeYear = new Date(startedAt).getFullYear();
    const badge = COSMETIC_CATALOG.find((item) => item.kind === "badge" && item.membershipYear === badgeYear) || COSMETIC_CATALOG.find((item) => item.kind === "badge" && item.source === "membership");
    const membership = {
      tier: "annual",
      startedAt,
      expiresAt,
      badgeId: badge?.id || "badge_annual_2026"
    };
    this.memberships.set(userId, membership);
    this.grantCosmetic(userId, membership.badgeId, "membership", expiresAt);
    this.grantCosmetic(userId, "banner_member_gold", "membership", expiresAt);
    return membership;
  }
  checkoutProduct(userId, request) {
    if (process.env.NODE_ENV === "production") {
      return { success: false, message: "Test checkout is disabled in production." };
    }
    if (request.paymentMethod !== "test") return { success: false, message: "Only the local test checkout is available." };
    const tokenPack = ["tokens_500", "tokens_1200", "tokens_2500"].map((id, index) => [{ id, tokens: [500, 1200, 2500][index] }]).flat().find((pack) => pack.id === request.productId);
    const orderId = `test_${crypto.randomUUID()}`;
    if (tokenPack) {
      this.addCurrency(userId, "tokens", tokenPack.tokens, "test_checkout", orderId);
      const receipt = { orderId, productId: tokenPack.id, testMode: true, tokensAdded: tokenPack.tokens };
      this.testOrders.set(orderId, { ...receipt, userId, createdAt: Date.now() });
      this.saveToDisk();
      return { success: true, receipt, social: this.getSocialAccountState(userId) || void 0 };
    }
    if (request.productId === "membership_annual") {
      const membership = this.extendMembership(userId, 365);
      const receipt = {
        orderId,
        productId: request.productId,
        testMode: true,
        tokensAdded: 0,
        membershipExpiresAt: membership.expiresAt
      };
      this.testOrders.set(orderId, { ...receipt, userId, createdAt: Date.now() });
      this.saveToDisk();
      return { success: true, receipt, social: this.getSocialAccountState(userId) || void 0 };
    }
    return { success: false, message: "Unknown checkout product." };
  }
  getChatHistory(scope, roomCode, limit = 50, includeHidden = false) {
    const normalizedRoom = scope === "room" ? (roomCode || "").trim().toUpperCase() : void 0;
    if (scope === "room" && !normalizedRoom) return [];
    const boundedLimit = Math.max(1, Math.min(100, Math.trunc(limit) || 50));
    return this.chatMessages.filter(
      (message) => message.scope === scope && (!normalizedRoom || message.roomCode === normalizedRoom) && (includeHidden || !message.hidden)
    ).sort((a, b) => a.createdAt - b.createdAt).slice(-boundedLimit);
  }
  sendChatMessage(userId, scope, roomCode, body) {
    const account = this.users.get(userId);
    if (!account) return { success: false, message: "Sign in to chat." };
    const cleanBody = String(body || "").replace(/\s+/g, " ").trim();
    if (!cleanBody) return { success: false, message: "Message cannot be empty." };
    if (cleanBody.length > 300) return { success: false, message: "Messages are limited to 300 characters." };
    const now = Date.now();
    const mutedUntil = this.chatMutes.get(userId) || 0;
    if (mutedUntil > now) {
      return { success: false, message: "Chat is muted for this account.", mutedUntil };
    }
    if (now - (this.chatLastSentAt.get(userId) || 0) < 1200) {
      return { success: false, message: "Slow down slightly before sending another message." };
    }
    const normalizedRoom = scope === "room" ? String(roomCode || "").trim().toUpperCase().slice(0, 16) : void 0;
    if (scope === "room" && !normalizedRoom) return { success: false, message: "Room code is required." };
    this.ensureSocialState(userId);
    const loadout = this.loadouts.get(userId) || { bannerId: null, iconId: null, badgeIds: [] };
    const icon = getCosmetic(loadout.iconId);
    const chatMessage = {
      id: crypto.randomUUID(),
      scope,
      roomCode: normalizedRoom,
      userId,
      driverTag: account.driverTag,
      displayName: account.displayName,
      avatarColor: account.avatarColor,
      iconGlyph: icon?.glyph || account.driverTag.slice(0, 2).toUpperCase(),
      iconAccent: icon?.accent || account.avatarColor,
      badgeGlyphs: loadout.badgeIds.map((id) => getCosmetic(id)?.glyph).filter((glyph) => Boolean(glyph)),
      body: cleanBody,
      createdAt: now
    };
    this.chatMessages.push(chatMessage);
    this.chatMessages = this.chatMessages.slice(-1e3);
    this.chatLastSentAt.set(userId, now);
    this.saveToDisk();
    return { success: true, chatMessage };
  }
  isProductionEnv() {
    return process.env.VERCEL === "1" || process.env.NODE_ENV === "production";
  }
  resolveDeveloperGrant(cleanTag, email, isGuest, hasPassword) {
    if (isGuest) return false;
    const cleanEmail = (email || "").trim().toLowerCase();
    if (this.isProductionEnv()) {
      return cleanEmail === DEVELOPER_EMAIL.toLowerCase() && hasPassword;
    }
    return isDeveloperTag(cleanTag, email);
  }
  getMaxTopSpeedForClass(vehicleClass) {
    const cls = (vehicleClass || "").trim().toUpperCase();
    if (cls.includes("GT4")) return 280;
    if (cls.includes("GT3") || cls.includes("GTE") || cls.includes("LMGT3") || cls.includes("GTD")) return 315;
    if (cls.includes("LMP2")) return 345;
    if (cls.includes("HYPERCAR") || cls.includes("LMH") || cls.includes("LMDH") || cls.includes("GTP")) return 375;
    if (cls.includes("F1") || cls.includes("FORMULA")) return 395;
    return 410;
  }
  computeLapAnomalies(entry) {
    const cid = (entry.circuitId || "").trim().toLowerCase();
    const bounds = CIRCUIT_HOMOLOGATION[cid];
    const flags = [];
    let sectorSumMs = null;
    let sectorMismatchMs = null;
    if (bounds) {
      if (entry.lapTimeMs < bounds.minPlausibleLapTimeMs) {
        flags.push("BELOW_HOMOLOGATION_MIN");
      }
      const avgSpeed = entry.averageSpeedKmh ?? computeLapAverageSpeedKmh(cid, entry.lapTimeMs);
      if (avgSpeed !== null && avgSpeed > bounds.maxPlausibleAverageSpeedKmh * 0.96) {
        flags.push("HIGH_AVG_SPEED");
      }
    }
    const maxTopSpeed = this.getMaxTopSpeedForClass(entry.vehicleClass);
    if (entry.topSpeedKmh > maxTopSpeed) {
      flags.push("EXTREME_TOP_SPEED");
    }
    if (Array.isArray(entry.sectorSplitsMs) && entry.sectorSplitsMs.length > 0) {
      sectorSumMs = Math.round(entry.sectorSplitsMs.reduce((sum, s) => sum + (Number.isFinite(s) ? s : 0), 0));
      sectorMismatchMs = Math.round(Math.abs(sectorSumMs - entry.lapTimeMs));
      if (sectorMismatchMs > 150) {
        flags.push("SECTOR_SUM_MISMATCH");
      }
    }
    if (entry.rank === 1 && !entry.hasGhostTrajectory) {
      flags.push("NO_GHOST_WR");
    }
    if (entry.verificationStatus === "flagged") {
      flags.push("FLAGGED_BY_STEWARD");
    }
    return {
      anomalyFlags: flags,
      homologationMinMs: bounds ? bounds.minPlausibleLapTimeMs : null,
      homologationMaxAvgKmh: bounds ? bounds.maxPlausibleAverageSpeedKmh : null,
      sectorSumMs,
      sectorMismatchMs
    };
  }
  enrichAdminTimeRow(entry) {
    const base = this.enrichLeaderboardEntry(entry);
    const anomaly = this.computeLapAnomalies(base);
    return {
      ...base,
      ...anomaly
    };
  }
  recomputeCircuitBoard(cid) {
    const board = this.leaderboards.get(cid);
    const clearedGhostKeys = [];
    if (!board) return { clearedGhostKeys };
    board.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
    const leaderTime = board[0]?.lapTimeMs || 0;
    board.forEach((entry, idx) => {
      entry.rank = idx + 1;
      entry.deltaToLeaderMs = Math.round(entry.lapTimeMs - leaderTime);
    });
    return { clearedGhostKeys };
  }
  entryGhostKey(circuitId, entryId) {
    return `${circuitId.trim().toLowerCase()}::${entryId}`;
  }
  findLeaderboardEntryWithBucketRank(circuitId, entryId) {
    const cid = (circuitId || "").trim().toLowerCase();
    const board = this.leaderboards.get(cid) || [];
    const entry = board.find((e) => e.id === entryId);
    if (!entry) return null;
    const targetBucket = normalizeLeaderboardClassBucket(entry.vehicleClass);
    const bucketEntries = board.filter((e) => normalizeLeaderboardClassBucket(e.vehicleClass) === targetBucket).sort((a, b) => a.lapTimeMs - b.lapTimeMs);
    const bucketRank = bucketEntries.findIndex((e) => e.id === entryId) + 1;
    if (bucketRank < 1) return null;
    return { entry, bucketRank };
  }
  getPublicEntryGhost(circuitId, entryId) {
    const cid = (circuitId || "").trim().toLowerCase();
    const match = this.findLeaderboardEntryWithBucketRank(cid, entryId);
    if (!match || match.bucketRank > MAX_STORED_GHOSTS_PER_CLASS) return null;
    const direct = this.entryGhosts.get(this.entryGhostKey(cid, entryId));
    const frames = direct && direct.length >= 2 ? direct : match.bucketRank === 1 || match.entry.rank === 1 ? this.wrGhosts.get(`${cid}_${match.entry.vehicleClass}_${match.entry.weather}`) || null : null;
    if (!frames || frames.length < 2) return null;
    return { entry: match.entry, bucketRank: match.bucketRank, keyframes: frames };
  }
  getAdminEntryGhost(adminUserId, circuitId, entryId) {
    if (!this.requireDeveloper(adminUserId)) return null;
    const cid = circuitId.trim().toLowerCase();
    const direct = this.entryGhosts.get(this.entryGhostKey(cid, entryId));
    if (direct && direct.length > 0) return direct;
    const entry = (this.leaderboards.get(cid) || []).find((e) => e.id === entryId);
    if (entry && entry.rank === 1) {
      return this.wrGhosts.get(`${cid}_${entry.vehicleClass}_${entry.weather}`) || null;
    }
    return null;
  }
  purgeDriverLapsInternal(driverTag, userId) {
    const tagKey = driverTag.trim().toLowerCase();
    let removedCount = 0;
    const clearedGhosts = [];
    for (const [cid, board] of this.leaderboards.entries()) {
      const toRemove = board.filter(
        (entry) => tagKey && entry.driverTag.trim().toLowerCase() === tagKey || userId && entry.userId === userId
      );
      if (toRemove.length === 0) continue;
      removedCount += toRemove.length;
      const remaining = board.filter((entry) => !toRemove.includes(entry));
      for (const removed of toRemove) {
        this.entryGhosts.delete(this.entryGhostKey(cid, removed.id));
        if (removed.rank === 1) {
          const vClass = removed.vehicleClass || "GTE";
          const weather = removed.weather || "clear";
          this.wrGhosts.delete(`${cid}_${vClass}_${weather}`);
          clearedGhosts.push({ circuitId: cid, vehicleClass: vClass, weather });
        }
      }
      remaining.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
      const leaderTime = remaining[0]?.lapTimeMs || 0;
      remaining.forEach((entry, idx) => {
        entry.rank = idx + 1;
        entry.deltaToLeaderMs = Math.round(entry.lapTimeMs - leaderTime);
        if (!this.entryGhosts.has(this.entryGhostKey(cid, entry.id)) && entry.rank !== 1) {
          entry.hasGhostTrajectory = false;
        }
      });
      this.leaderboards.set(cid, remaining);
    }
    if (userId) {
      this.personalRecords.set(userId, []);
    }
    return { removedCount, clearedGhosts };
  }
  getAdminOverview(adminUserId, diagnostics) {
    if (!this.requireDeveloper(adminUserId)) return null;
    let creditsOutstanding = 0;
    let tokensOutstanding = 0;
    let activeMemberships = 0;
    let registeredDrivers = 0;
    let guestDrivers = 0;
    let bannedDrivers = 0;
    for (const [userId, account] of this.users.entries()) {
      const wallet = this.wallets.get(userId);
      creditsOutstanding += wallet?.credits || 0;
      tokensOutstanding += wallet?.tokens || 0;
      if (this.getActiveMembership(userId)) activeMemberships += 1;
      if (account.isGuest) guestDrivers += 1;
      else registeredDrivers += 1;
      if (this.bannedUsers.has(userId)) bannedDrivers += 1;
    }
    let verifiedTimes = 0;
    let flaggedTimes = 0;
    let anomalyTimes = 0;
    let verifiedStatusTimes = 0;
    let circuitsWithTimes = 0;
    for (const board of this.leaderboards.values()) {
      if (board.length > 0) circuitsWithTimes += 1;
      for (const entry of board) {
        verifiedTimes += 1;
        if (entry.verificationStatus === "flagged") flaggedTimes += 1;
        if (entry.verificationStatus === "verified") verifiedStatusTimes += 1;
        const { anomalyFlags } = this.computeLapAnomalies(entry);
        if (anomalyFlags.some((f) => f !== "NO_GHOST_WR")) anomalyTimes += 1;
      }
    }
    const activeRooms = this.listAdminRooms(adminUserId)?.length || 0;
    return {
      drivers: this.users.size,
      registeredDrivers,
      guestDrivers,
      bannedDrivers,
      verifiedTimes,
      flaggedTimes,
      anomalyTimes,
      verifiedStatusTimes,
      activeSignalRooms: activeRooms,
      circuitsWithTimes,
      chatMessages: this.chatMessages.filter((message) => !message.hidden).length,
      creditsOutstanding,
      tokensOutstanding,
      activeMemberships,
      diagnostics: diagnostics ? {
        leaderboardBackend: diagnostics.leaderboardBackend || "memory",
        accountBackend: diagnostics.accountBackend || "memory",
        signalBackend: diagnostics.signalBackend || "memory",
        setupBackend: diagnostics.setupBackend || "memory",
        runtime: diagnostics.runtime || (process.env.VERCEL === "1" ? "vercel" : "local"),
        nodeVersion: process.version,
        uptimeSec: Math.round(process.uptime()),
        serverTime: Date.now(),
        adminSecretEnabled: Boolean(diagnostics.adminSecretEnabled)
      } : void 0,
      recentAudit: this.auditLogs.slice(0, 12)
    };
  }
  listAdminUsers(adminUserId) {
    if (!this.requireDeveloper(adminUserId)) return null;
    const now = Date.now();
    const lapCountsByTag = /* @__PURE__ */ new Map();
    const leaderboardMetaByTag = /* @__PURE__ */ new Map();
    for (const board of this.leaderboards.values()) {
      for (const entry of board) {
        const tagKey = entry.driverTag.trim().toLowerCase();
        lapCountsByTag.set(tagKey, (lapCountsByTag.get(tagKey) || 0) + 1);
        const prev = leaderboardMetaByTag.get(tagKey);
        if (!prev || entry.timestamp > prev.timestamp) {
          leaderboardMetaByTag.set(tagKey, entry);
        }
      }
    }
    const rows = Array.from(this.users.values()).map((account) => {
      const ban = this.bannedUsers.get(account.id);
      const muteUntil = this.chatMutes.get(account.id);
      const tagKey = account.driverTag.trim().toLowerCase();
      return {
        userId: account.id,
        driverTag: account.driverTag,
        displayName: account.displayName,
        countryCode: account.countryCode,
        email: account.email,
        emailVerified: Boolean(account.emailVerified),
        isGuest: account.isGuest,
        isDeveloper: Boolean(account.isDeveloper),
        isBanned: Boolean(ban),
        banReason: ban?.reason,
        bannedAt: ban?.bannedAt,
        mutedUntil: muteUntil && muteUntil > now ? muteUntil : null,
        leaderboardLapCount: lapCountsByTag.get(tagKey) || 0,
        savedSetupsCount: (this.carSetups.get(account.id) || []).length,
        source: "account",
        createdAt: account.createdAt,
        stats: this.stats.get(account.id) || null,
        wallet: this.wallets.get(account.id) || { credits: 0, tokens: 0 },
        membershipExpiresAt: this.memberships.get(account.id)?.expiresAt || null
      };
    });
    for (const [tagKey, latest] of leaderboardMetaByTag.entries()) {
      if (this.tagToUserId.has(tagKey)) continue;
      rows.push({
        userId: latest.userId || `lb_${tagKey}`,
        driverTag: latest.driverTag,
        displayName: latest.displayName || latest.driverTag,
        countryCode: latest.countryCode || "GLOBAL",
        email: void 0,
        emailVerified: false,
        isGuest: true,
        isDeveloper: false,
        isBanned: false,
        mutedUntil: null,
        leaderboardLapCount: lapCountsByTag.get(tagKey) || 0,
        savedSetupsCount: 0,
        source: "leaderboard-only",
        createdAt: latest.timestamp,
        stats: null,
        wallet: { credits: 0, tokens: 0 },
        membershipExpiresAt: null
      });
    }
    return rows.sort((a, b) => (b.stats?.lastActive || b.createdAt) - (a.stats?.lastActive || a.createdAt));
  }
  enrichLeaderboardEntry(entry) {
    const averageSpeedKmh = entry.averageSpeedKmh ?? computeLapAverageSpeedKmh(entry.circuitId, entry.lapTimeMs) ?? void 0;
    const userId = entry.userId || this.tagToUserId.get(entry.driverTag.trim().toLowerCase());
    if (!userId) {
      return averageSpeedKmh !== void 0 && entry.averageSpeedKmh === void 0 ? { ...entry, averageSpeedKmh } : entry;
    }
    this.ensureSocialState(userId);
    const loadout = this.loadouts.get(userId);
    const banner = getCosmetic(loadout?.bannerId);
    const icon = getCosmetic(loadout?.iconId);
    return {
      ...entry,
      averageSpeedKmh,
      userId,
      bannerBackground: banner?.background,
      iconGlyph: icon?.glyph,
      iconAccent: icon?.accent,
      badgeGlyphs: (loadout?.badgeIds || []).map((id) => getCosmetic(id)?.glyph).filter((glyph) => Boolean(glyph))
    };
  }
  listAdminTimes(adminUserId, circuitId, search = "", limit = 100, options) {
    if (!this.requireDeveloper(adminUserId)) return null;
    const query = search.trim().toLowerCase();
    const classFilter = (options?.vehicleClass || "").trim().toLowerCase();
    const statusFilter = (options?.status || "all").trim().toLowerCase();
    const sortMode = options?.sort || "newest";
    const all = Array.from(this.leaderboards.entries()).filter(([circuit]) => !circuitId || circuit === circuitId.toLowerCase()).flatMap(([, board]) => board).map((entry) => this.enrichAdminTimeRow(entry)).filter((entry) => {
      if (query) {
        const hay = [entry.driverTag, entry.displayName, entry.vehicleName, entry.vehicleId, entry.id].join(" ").toLowerCase();
        if (!hay.includes(query)) return false;
      }
      if (classFilter && (entry.vehicleClass || "").trim().toLowerCase() !== classFilter) return false;
      if (statusFilter === "flagged") return entry.verificationStatus === "flagged";
      if (statusFilter === "verified") return entry.verificationStatus === "verified";
      if (statusFilter === "unreviewed") return !entry.verificationStatus || entry.verificationStatus === "unreviewed";
      if (statusFilter === "anomalies") return entry.anomalyFlags.length > 0;
      return true;
    });
    if (sortMode === "fastest") {
      all.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
    } else if (sortMode === "suspicious") {
      all.sort((a, b) => b.anomalyFlags.length - a.anomalyFlags.length || a.lapTimeMs - b.lapTimeMs);
    } else {
      all.sort((a, b) => b.timestamp - a.timestamp);
    }
    return { entries: all.slice(0, Math.max(1, Math.min(500, limit))), total: all.length };
  }
  getAdminLapDetail(adminUserId, circuitId, entryId, externalGhostFrames) {
    if (!this.requireDeveloper(adminUserId)) return null;
    const cid = circuitId.trim().toLowerCase();
    const board = this.leaderboards.get(cid);
    if (!board) return null;
    const raw = board.find((e) => e.id === entryId);
    if (!raw) return null;
    const entry = this.enrichAdminTimeRow(raw);
    const classKey = normalizeClassKey(raw.vehicleClass);
    const classPeers = board.filter((e) => normalizeClassKey(e.vehicleClass) === classKey).slice().sort((a, b) => a.lapTimeMs - b.lapTimeMs).slice(0, 5).map((e) => this.enrichAdminTimeRow(e));
    const ghostFrames = externalGhostFrames && externalGhostFrames.length > 0 ? externalGhostFrames : this.entryGhosts.get(this.entryGhostKey(cid, raw.id)) || (raw.rank === 1 ? this.wrGhosts.get(`${cid}_${raw.vehicleClass}_${raw.weather}`) || null : null);
    let ghostSummary = null;
    if (ghostFrames && ghostFrames.length > 0) {
      let maxFrameJumpM = 0;
      let maxInferredSpeedKmh = 0;
      let totalDistM = 0;
      let jumpCountOver25m = 0;
      const segmentSpeeds = [0];
      const jumpFlags = [false];
      for (let i = 1; i < ghostFrames.length; i++) {
        const a = ghostFrames[i - 1];
        const b = ghostFrames[i];
        const dx = (b.x ?? 0) - (a.x ?? 0);
        const dy = (b.y ?? 0) - (a.y ?? 0);
        const dz = (b.z ?? 0) - (a.z ?? 0);
        const dist = Math.hypot(dx, dy, dz);
        totalDistM += dist;
        const dtSec = Math.max(1e-3, ((b.timeMs ?? 0) - (a.timeMs ?? 0)) / 1e3);
        const isJump = dist > 25;
        if (isJump) jumpCountOver25m += 1;
        if (dist > maxFrameJumpM) maxFrameJumpM = dist;
        const speedKmh = dist / dtSec * 3.6;
        segmentSpeeds.push(Math.min(speedKmh, 2e3));
        jumpFlags.push(isJump);
        if (speedKmh > maxInferredSpeedKmh && speedKmh < 2e3) maxInferredSpeedKmh = speedKmh;
      }
      const durationMs = Math.max(0, Math.round(ghostFrames[ghostFrames.length - 1].timeMs - ghostFrames[0].timeMs));
      const avgInferredSpeedKmh = durationMs > 0 ? totalDistM / (durationMs / 1e3) * 3.6 : 0;
      const keepTrace = /* @__PURE__ */ new Set([0, ghostFrames.length - 1]);
      for (let i = 1; i < ghostFrames.length; i++) {
        if (jumpFlags[i]) {
          keepTrace.add(i - 1);
          keepTrace.add(i);
        }
      }
      const targetPoints = 180;
      if (ghostFrames.length <= targetPoints) {
        for (let i = 0; i < ghostFrames.length; i++) keepTrace.add(i);
      } else {
        const budget = Math.max(0, targetPoints - keepTrace.size);
        for (let k = 1; k <= budget; k++) {
          keepTrace.add(Math.min(ghostFrames.length - 1, Math.round(k * (ghostFrames.length - 1) / (budget + 1))));
        }
      }
      const tracePoints = Array.from(keepTrace).sort((a, b) => a - b).map((idx) => ({
        x: Math.round((ghostFrames[idx].x ?? 0) * 10) / 10,
        z: Math.round((ghostFrames[idx].z ?? 0) * 10) / 10,
        speedKmh: Math.round((segmentSpeeds[idx] || 0) * 10) / 10,
        timeMs: Math.round(ghostFrames[idx].timeMs ?? 0),
        ...jumpFlags[idx] ? { isJump: true } : {}
      }));
      ghostSummary = {
        frameCount: ghostFrames.length,
        durationMs,
        maxFrameJumpM: Math.round(maxFrameJumpM * 100) / 100,
        maxInferredSpeedKmh: Math.round(maxInferredSpeedKmh * 10) / 10,
        avgInferredSpeedKmh: Math.round(avgInferredSpeedKmh * 10) / 10,
        jumpCountOver25m,
        tracePoints
      };
    }
    return { entry, classPeers, ghostSummary };
  }
  updateLeaderboardTime(adminUserId, payload) {
    if (!this.requireDeveloper(adminUserId)) return { success: false, message: "Admin authorization required." };
    const cleanReason = String(payload.reason || "").trim();
    if (cleanReason.length < 3 || cleanReason.length > 300) {
      return { success: false, message: "Provide a moderation reason between 3 and 300 characters." };
    }
    const cid = payload.circuitId.trim().toLowerCase();
    const board = this.leaderboards.get(cid);
    if (!board) return { success: false, message: "Leaderboard not found." };
    const entry = board.find((e) => e.id === payload.entryId);
    if (!entry) return { success: false, message: "Timed entry not found." };
    const admin = this.users.get(adminUserId);
    const changes = {};
    let isDataEdit = false;
    if (typeof payload.lapTimeMs === "number") {
      if (!Number.isFinite(payload.lapTimeMs) || payload.lapTimeMs < 5e3 || payload.lapTimeMs > 36e5) {
        return { success: false, message: "Lap time must be between 5 seconds and 60 minutes." };
      }
      if (Math.round(payload.lapTimeMs) !== Math.round(entry.lapTimeMs)) {
        changes.prevLapTimeMs = entry.lapTimeMs;
        changes.lapTimeMs = Math.round(payload.lapTimeMs);
        entry.lapTimeMs = Math.round(payload.lapTimeMs);
        entry.lapTimeFormatted = formatLapTime(entry.lapTimeMs);
        entry.averageSpeedKmh = computeLapAverageSpeedKmh(cid, entry.lapTimeMs) ?? void 0;
        isDataEdit = true;
      }
    }
    if (typeof payload.topSpeedKmh === "number") {
      if (!Number.isFinite(payload.topSpeedKmh) || payload.topSpeedKmh < 0 || payload.topSpeedKmh > 600) {
        return { success: false, message: "Top speed must be between 0 and 600 km/h." };
      }
      const nextTop = Math.round(payload.topSpeedKmh * 10) / 10;
      if (nextTop !== entry.topSpeedKmh) {
        changes.prevTopSpeedKmh = entry.topSpeedKmh;
        changes.topSpeedKmh = nextTop;
        entry.topSpeedKmh = nextTop;
        isDataEdit = true;
      }
    }
    if (typeof payload.vehicleClass === "string" && payload.vehicleClass.trim()) {
      const nextClass = payload.vehicleClass.trim().slice(0, 24);
      if (nextClass !== entry.vehicleClass) {
        changes.prevVehicleClass = entry.vehicleClass;
        changes.vehicleClass = nextClass;
        entry.vehicleClass = nextClass;
        isDataEdit = true;
      }
    }
    if (typeof payload.weather === "string" && payload.weather.trim()) {
      const nextWeather = payload.weather.trim().toLowerCase().slice(0, 24);
      if (nextWeather !== entry.weather) {
        changes.prevWeather = entry.weather;
        changes.weather = nextWeather;
        entry.weather = nextWeather;
        isDataEdit = true;
      }
    }
    if (payload.verificationStatus && ["unreviewed", "verified", "flagged"].includes(payload.verificationStatus)) {
      changes.verificationStatus = payload.verificationStatus;
      entry.verificationStatus = payload.verificationStatus;
      entry.reviewedBy = admin?.driverTag || "ADMIN";
      entry.reviewedAt = Date.now();
    }
    if (typeof payload.reviewNote === "string") {
      entry.reviewNote = payload.reviewNote.trim().slice(0, 300);
      entry.reviewedBy = admin?.driverTag || "ADMIN";
      entry.reviewedAt = Date.now();
      changes.reviewNote = entry.reviewNote;
    }
    let clearedGhostKey;
    if (payload.clearGhost) {
      entry.hasGhostTrajectory = false;
      this.entryGhosts.delete(this.entryGhostKey(cid, entry.id));
      const key = `${cid}_${entry.vehicleClass}_${entry.weather}`;
      this.wrGhosts.delete(key);
      clearedGhostKey = { circuitId: cid, vehicleClass: entry.vehicleClass, weather: entry.weather };
      changes.clearedGhost = true;
    }
    this.recomputeCircuitBoard(cid);
    this.recordAudit(
      adminUserId,
      isDataEdit ? "edit_time" : "verify_time",
      "time",
      entry.id,
      cleanReason,
      { circuitId: cid, driverTag: entry.driverTag, ...changes }
    );
    this.saveToDisk();
    return {
      success: true,
      entry: this.enrichAdminTimeRow(entry),
      clearedGhostKey
    };
  }
  bulkDeleteLeaderboardTimes(adminUserId, targets, reason) {
    if (!this.requireDeveloper(adminUserId)) {
      return { success: false, message: "Admin authorization required.", deleted: 0, failed: 0, clearedGhostKeys: [] };
    }
    const cleanReason = String(reason || "").trim();
    if (cleanReason.length < 3 || cleanReason.length > 300) {
      return { success: false, message: "Provide a moderation reason between 3 and 300 characters.", deleted: 0, failed: 0, clearedGhostKeys: [] };
    }
    if (!Array.isArray(targets) || targets.length === 0 || targets.length > 100) {
      return { success: false, message: "Select between 1 and 100 laps to delete.", deleted: 0, failed: 0, clearedGhostKeys: [] };
    }
    let deleted = 0;
    let failed = 0;
    const clearedGhostKeys = [];
    for (const target of targets) {
      if (!target?.circuitId || !target?.entryId) {
        failed += 1;
        continue;
      }
      const cid = target.circuitId.trim().toLowerCase();
      const board = this.leaderboards.get(cid);
      const existing = board?.find((e) => e.id === target.entryId);
      const res = this.deleteLeaderboardTime(adminUserId, cid, target.entryId, cleanReason);
      if (res.success) {
        deleted += 1;
        if (existing && existing.rank === 1) {
          clearedGhostKeys.push({ circuitId: cid, vehicleClass: existing.vehicleClass || "GTE", weather: existing.weather || "clear" });
        }
      } else {
        failed += 1;
      }
    }
    this.recordAudit(adminUserId, "bulk_delete_times", "time", `bulk:${deleted}`, cleanReason, { deleted, failed });
    this.saveToDisk();
    return { success: deleted > 0, deleted, failed, clearedGhostKeys };
  }
  updateUserAccount(adminUserId, payload) {
    if (!this.requireDeveloper(adminUserId)) return { success: false, message: "Admin authorization required." };
    const cleanReason = String(payload.reason || "").trim();
    if (cleanReason.length < 3 || cleanReason.length > 300) {
      return { success: false, message: "Provide a reason between 3 and 300 characters." };
    }
    const account = this.users.get(payload.userId);
    if (!account) return { success: false, message: "Driver account not found." };
    if (payload.userId === adminUserId && payload.isDeveloper === false) {
      return { success: false, message: "You cannot remove developer access from your own active session." };
    }
    const oldTagKey = account.driverTag.trim().toLowerCase();
    const oldEmailKey = (account.email || "").trim().toLowerCase();
    const changes = {};
    if (typeof payload.driverTag === "string" && payload.driverTag.trim()) {
      const nextTag = payload.driverTag.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
      if (nextTag.length < 2 || nextTag.length > 16) {
        return { success: false, message: "Driver tag must be 2\u201316 alphanumeric characters." };
      }
      const nextTagKey = nextTag.toLowerCase();
      const owner = this.tagToUserId.get(nextTagKey);
      if (owner && owner !== account.id) {
        return { success: false, message: `Driver tag "${nextTag}" is already taken.` };
      }
      if (nextTag !== account.driverTag) {
        changes.prevDriverTag = account.driverTag;
        changes.driverTag = nextTag;
        this.tagToUserId.delete(oldTagKey);
        this.tagToUserId.set(nextTagKey, account.id);
        account.driverTag = nextTag;
      }
    }
    if (typeof payload.displayName === "string" && payload.displayName.trim()) {
      const nextName = payload.displayName.trim().slice(0, 32);
      if (nextName !== account.displayName) {
        changes.displayName = nextName;
        account.displayName = nextName;
      }
    }
    if (typeof payload.countryCode === "string" && payload.countryCode.trim()) {
      const nextCountry = payload.countryCode.trim().toUpperCase().slice(0, 8);
      if (nextCountry !== account.countryCode) {
        changes.countryCode = nextCountry;
        account.countryCode = nextCountry;
      }
    }
    if (typeof payload.email === "string" && payload.email.trim()) {
      const nextEmail = payload.email.trim().toLowerCase();
      const owner = this.emailToUserId.get(nextEmail);
      if (owner && owner !== account.id) {
        return { success: false, message: `Email "${nextEmail}" is already registered.` };
      }
      if (nextEmail !== oldEmailKey) {
        this.emailToUserId.delete(oldEmailKey);
        account.email = nextEmail;
        if (!account.isGuest) this.emailToUserId.set(nextEmail, account.id);
        changes.email = nextEmail;
      }
    }
    if (typeof payload.isDeveloper === "boolean" && payload.isDeveloper !== Boolean(account.isDeveloper)) {
      account.isDeveloper = payload.isDeveloper;
      changes.isDeveloper = payload.isDeveloper;
    }
    if (typeof payload.isGuest === "boolean" && payload.isGuest !== account.isGuest) {
      account.isGuest = payload.isGuest;
      if (account.isGuest) this.emailToUserId.delete((account.email || "").trim().toLowerCase());
      else if (account.email) this.emailToUserId.set(account.email.trim().toLowerCase(), account.id);
      changes.isGuest = payload.isGuest;
    }
    const profile = this.profiles.get(account.id);
    if (profile) {
      profile.driverTag = account.driverTag;
      profile.displayName = account.displayName;
      profile.countryCode = account.countryCode;
      profile.isDeveloper = account.isDeveloper;
    }
    const stats = this.stats.get(account.id);
    if (stats) stats.driverTag = account.driverTag;
    for (const [cid, board] of this.leaderboards.entries()) {
      let modified = false;
      for (const entry of board) {
        if (entry.userId === account.id || entry.driverTag.trim().toLowerCase() === oldTagKey) {
          entry.driverTag = account.driverTag;
          entry.displayName = account.displayName;
          entry.countryCode = account.countryCode;
          modified = true;
        }
      }
      if (modified) this.leaderboards.set(cid, board);
    }
    this.recordAudit(adminUserId, "edit_user", "user", account.id, cleanReason, changes);
    this.saveToDisk();
    return { success: true, account };
  }
  setUserBan(adminUserId, targetUserId, banned, reason, purgeLaps = false) {
    if (!this.requireDeveloper(adminUserId)) return { success: false, message: "Admin authorization required." };
    if (targetUserId === adminUserId) return { success: false, message: "You cannot ban your own developer account." };
    const cleanReason = String(reason || "").trim();
    if (cleanReason.length < 3 || cleanReason.length > 300) {
      return { success: false, message: "Provide a moderation reason between 3 and 300 characters." };
    }
    const account = this.users.get(targetUserId);
    if (!account) return { success: false, message: "Driver account not found." };
    const admin = this.users.get(adminUserId);
    let removedLaps = 0;
    let clearedGhosts = [];
    if (banned) {
      this.bannedUsers.set(targetUserId, {
        reason: cleanReason,
        bannedAt: Date.now(),
        bannedBy: admin?.driverTag || "ADMIN"
      });
      for (const [tok, uid] of this.sessions.entries()) {
        if (uid === targetUserId) {
          this.revokedTokens.add(tok);
          this.sessions.delete(tok);
        }
      }
      if (purgeLaps) {
        const purged = this.purgeDriverLapsInternal(account.driverTag, targetUserId);
        removedLaps = purged.removedCount;
        clearedGhosts = purged.clearedGhosts;
      }
    } else {
      this.bannedUsers.delete(targetUserId);
    }
    this.recordAudit(adminUserId, banned ? "ban_user" : "unban_user", "user", targetUserId, cleanReason, {
      driverTag: account.driverTag,
      purgeLaps,
      removedLaps
    });
    this.saveToDisk();
    return { success: true, removedLaps, clearedGhosts, driverTag: account.driverTag };
  }
  deleteUserAccount(adminUserId, targetUserId, reason, purgeLaps = true, fallbackDriverTag) {
    if (!this.requireDeveloper(adminUserId)) return { success: false, message: "Admin authorization required." };
    if (targetUserId === adminUserId) return { success: false, message: "You cannot delete your own developer account." };
    const cleanReason = String(reason || "").trim();
    if (cleanReason.length < 3 || cleanReason.length > 300) {
      return { success: false, message: "Provide a reason between 3 and 300 characters." };
    }
    const account = this.users.get(targetUserId);
    const driverTag = account?.driverTag || fallbackDriverTag?.trim() || "";
    if (!account && !driverTag) {
      return { success: false, message: "Driver account not found." };
    }
    let removedLaps = 0;
    let clearedGhosts = [];
    if (purgeLaps && driverTag) {
      const purged = this.purgeDriverLapsInternal(driverTag, account ? targetUserId : void 0);
      removedLaps = purged.removedCount;
      clearedGhosts = purged.clearedGhosts;
    }
    if (account) {
      this.tagToUserId.delete(account.driverTag.trim().toLowerCase());
      if (account.email && !account.isGuest) {
        this.emailToUserId.delete(account.email.trim().toLowerCase());
      }
      this.users.delete(targetUserId);
      this.passwords.delete(targetUserId);
      this.profiles.delete(targetUserId);
      this.stats.delete(targetUserId);
      this.personalRecords.delete(targetUserId);
      this.wallets.delete(targetUserId);
      this.ledgers.delete(targetUserId);
      this.inventories.delete(targetUserId);
      this.loadouts.delete(targetUserId);
      this.memberships.delete(targetUserId);
      this.chatMutes.delete(targetUserId);
      this.carSetups.delete(targetUserId);
      this.bannedUsers.delete(targetUserId);
      this.deletedUserIds.add(targetUserId);
      for (const [tok, uid] of this.sessions.entries()) {
        if (uid === targetUserId) {
          this.revokedTokens.add(tok);
          this.sessions.delete(tok);
        }
      }
    }
    this.recordAudit(adminUserId, "delete_user", "user", targetUserId, cleanReason, {
      driverTag,
      source: account ? "account" : "leaderboard-only",
      purgeLaps,
      removedLaps
    });
    this.saveToDisk();
    return { success: true, removedLaps, clearedGhosts, driverTag };
  }
  listAuthorizedShortTags(adminUserId) {
    if (!this.requireDeveloper(adminUserId)) return null;
    return Array.from(this.authorizedShortTags).sort();
  }
  setAuthorizedShortTag(adminUserId, tag, enabled, reason) {
    if (!this.requireDeveloper(adminUserId)) return { success: false, message: "Admin authorization required." };
    const cleanTag = String(tag || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    if (cleanTag.length < 2 || cleanTag.length > 3) {
      return { success: false, message: "Short tag must be 2 or 3 characters long." };
    }
    const cleanReason = String(reason || "").trim();
    if (cleanReason.length < 3 || cleanReason.length > 300) {
      return { success: false, message: "Provide a reason between 3 and 300 characters." };
    }
    if (!enabled && cleanTag === "le") {
      return { success: false, message: 'The primary developer tag "le" cannot be revoked.' };
    }
    if (enabled) this.authorizedShortTags.add(cleanTag);
    else this.authorizedShortTags.delete(cleanTag);
    this.recordAudit(
      adminUserId,
      enabled ? "grant_short_tag" : "revoke_short_tag",
      "system",
      cleanTag.toUpperCase(),
      cleanReason
    );
    this.saveToDisk();
    return { success: true, tags: Array.from(this.authorizedShortTags).sort() };
  }
  listAdminRooms(adminUserId) {
    if (!this.requireDeveloper(adminUserId)) return null;
    const now = Date.now();
    return Array.from(this.signalRooms.values()).filter((room) => now - room.lastActivity <= SIGNAL_STALE_PEER_MS && room.peers.size > 0).map((room) => {
      const host = Array.from(room.peers.values()).find((p) => p.isHost);
      return {
        roomCode: room.roomCode,
        hostTag: host?.driverTag || "HOST",
        circuit: room.circuit,
        sessionStage: room.sessionStage,
        lapCount: room.lapCount,
        driverCount: room.peers.size,
        maxDrivers: room.maxDrivers,
        collisionEnabled: room.collisionEnabled,
        isPublic: room.isPublic,
        lastActivity: room.lastActivity
      };
    }).sort((a, b) => b.lastActivity - a.lastActivity);
  }
  exportAdminSanitizedSnapshot(adminUserId) {
    if (!this.requireDeveloper(adminUserId)) return null;
    return {
      exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
      users: Array.from(this.users.values()).map((u) => ({
        ...u,
        isBanned: this.bannedUsers.has(u.id),
        ban: this.bannedUsers.get(u.id) || null
      })),
      stats: Array.from(this.stats.entries()),
      personalRecords: Array.from(this.personalRecords.entries()),
      leaderboards: Array.from(this.leaderboards.entries()),
      wallets: Array.from(this.wallets.entries()),
      memberships: Array.from(this.memberships.entries()),
      chatMessages: this.chatMessages,
      chatMutes: Array.from(this.chatMutes.entries()),
      auditLogs: this.auditLogs,
      authorizedShortTags: Array.from(this.authorizedShortTags).sort(),
      deletedUserIds: Array.from(this.deletedUserIds)
    };
  }
  ensureDeveloperOwnerSession() {
    const devEmail = DEVELOPER_EMAIL.toLowerCase();
    let userId = this.emailToUserId.get(devEmail) || this.tagToUserId.get("le");
    let account = userId ? this.users.get(userId) : void 0;
    if (!account) {
      userId = `usr_dev_owner`;
      const now = Date.now();
      account = {
        id: userId,
        driverTag: "LE",
        email: DEVELOPER_EMAIL,
        emailVerified: true,
        displayName: "le",
        countryCode: "GLOBAL",
        avatarColor: "#f59e0b",
        preferredUnits: "km/h",
        isGuest: false,
        isDeveloper: true,
        createdAt: now
      };
      this.users.set(userId, account);
      this.tagToUserId.set("le", userId);
      this.emailToUserId.set(devEmail, userId);
      this.profiles.set(userId, {
        userId,
        driverTag: "LE",
        displayName: "le",
        countryCode: "GLOBAL",
        avatarColor: "#f59e0b",
        preferredUnits: "km/h",
        isDeveloper: true,
        joinedDate: now
      });
      this.stats.set(userId, {
        userId,
        driverTag: "LE",
        totalDistanceKm: 0,
        totalLapsCompleted: 0,
        cleanLapsCompleted: 0,
        cleanLapRatio: 100,
        favoriteVehicle: "Porsche 911 RSR-19 (992)",
        favoriteLivery: "Rexy Green #80",
        totalFlightTimeSeconds: 0,
        maxTopSpeedKmh: 0,
        lastActive: now,
        vehiclesDriven: {},
        liveriesUsed: {}
      });
      this.personalRecords.set(userId, []);
    } else if (!account.isDeveloper) {
      account.isDeveloper = true;
      const profile = this.profiles.get(account.id);
      if (profile) profile.isDeveloper = true;
    }
    this.deletedUserIds.delete(account.id);
    this.bannedUsers.delete(account.id);
    this.ensureSocialState(account.id);
    const sessionToken = this.createSignedSessionToken(account);
    this.sessions.set(sessionToken, account.id);
    this.saveToDisk();
    return {
      success: true,
      account,
      profile: this.profiles.get(account.id),
      stats: this.stats.get(account.id),
      personalRecords: this.personalRecords.get(account.id) || [],
      sessionToken
    };
  }
  deleteLeaderboardTime(adminUserId, circuitId, entryId, reason) {
    if (!this.requireDeveloper(adminUserId)) return { success: false, message: "Admin authorization required." };
    const cleanReason = String(reason || "").trim();
    if (cleanReason.length < 3 || cleanReason.length > 300) return { success: false, message: "Provide a moderation reason between 3 and 300 characters." };
    const cid = circuitId.trim().toLowerCase();
    const board = this.leaderboards.get(cid);
    if (!board) return { success: false, message: "Leaderboard not found." };
    const index = board.findIndex((entry) => entry.id === entryId);
    if (index < 0) return { success: false, message: "Timed entry not found." };
    const [removed] = board.splice(index, 1);
    const wasLeader = removed.rank === 1;
    this.entryGhosts.delete(this.entryGhostKey(cid, removed.id));
    const records = this.personalRecords.get(removed.userId || "") || [];
    const nextRecords = records.filter(
      (record) => !(record.circuitId === removed.circuitId && record.vehicleId === removed.vehicleId && record.weather === removed.weather && Math.abs(record.bestLapTimeMs - removed.lapTimeMs) <= 1)
    );
    if (removed.userId) this.personalRecords.set(removed.userId, nextRecords);
    board.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
    const leaderTime = board[0]?.lapTimeMs || 0;
    board.forEach((entry, idx) => {
      entry.rank = idx + 1;
      entry.deltaToLeaderMs = Math.round(entry.lapTimeMs - leaderTime);
      if (wasLeader && !this.entryGhosts.has(this.entryGhostKey(cid, entry.id))) {
        entry.hasGhostTrajectory = false;
      }
    });
    if (wasLeader) {
      this.wrGhosts.delete(`${cid}_${removed.vehicleClass}_${removed.weather}`);
    }
    this.recordAudit(adminUserId, "delete_time", "time", removed.id, cleanReason, {
      circuitId: cid,
      driverTag: removed.driverTag,
      lapTimeMs: removed.lapTimeMs
    });
    this.saveToDisk();
    return { success: true };
  }
  listAdminChat(adminUserId, limit = 100) {
    if (!this.requireDeveloper(adminUserId)) return null;
    return this.chatMessages.slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, Math.max(1, Math.min(200, limit)));
  }
  moderateChatMessage(adminUserId, messageId, action, reason) {
    if (!this.requireDeveloper(adminUserId)) return { success: false, message: "Admin authorization required." };
    const cleanReason = String(reason || "").trim();
    if (cleanReason.length < 3) return { success: false, message: "Provide a moderation reason." };
    const message = this.chatMessages.find((item) => item.id === messageId);
    if (!message) return { success: false, message: "Message not found." };
    const admin = this.users.get(adminUserId);
    message.hidden = action === "delete";
    message.moderatedAt = Date.now();
    message.moderatedBy = admin?.driverTag;
    this.recordAudit(adminUserId, action === "delete" ? "delete_chat" : "restore_chat", "chat", message.id, cleanReason, {
      driverTag: message.driverTag,
      scope: message.scope
    });
    this.saveToDisk();
    return { success: true };
  }
  setChatMute(adminUserId, targetUserId, minutes, reason) {
    if (!this.requireDeveloper(adminUserId)) return { success: false, message: "Admin authorization required." };
    if (!this.users.has(targetUserId)) return { success: false, message: "Driver not found." };
    const cleanReason = String(reason || "").trim();
    if (cleanReason.length < 3) return { success: false, message: "Provide a moderation reason." };
    if (Math.trunc(minutes) === 0) {
      this.chatMutes.delete(targetUserId);
      this.recordAudit(adminUserId, "unmute_chat", "user", targetUserId, cleanReason, { minutes: 0 });
      this.saveToDisk();
      return { success: true };
    }
    const duration = Math.max(1, Math.min(10080, Math.trunc(minutes) || 60));
    this.chatMutes.set(targetUserId, Date.now() + duration * 60 * 1e3);
    this.recordAudit(adminUserId, "mute_chat", "user", targetUserId, cleanReason, { minutes: duration });
    this.saveToDisk();
    return { success: true };
  }
  adjustCurrency(adminUserId, targetUserId, currency, amount, reason) {
    if (!this.requireDeveloper(adminUserId)) return { success: false, message: "Admin authorization required." };
    if (!this.users.has(targetUserId)) return { success: false, message: "Driver not found." };
    const cleanReason = String(reason || "").trim();
    if (cleanReason.length < 3) return { success: false, message: "Provide an adjustment reason." };
    if (!Number.isFinite(amount) || Math.trunc(amount) === 0) return { success: false, message: "Amount must be a non-zero whole number." };
    const result = this.addCurrency(targetUserId, currency, Math.trunc(amount), "admin_adjustment", cleanReason);
    if (!result) return { success: false, message: "Adjustment would create a negative balance." };
    this.recordAudit(adminUserId, "adjust_currency", "economy", targetUserId, cleanReason, { currency, amount: Math.trunc(amount) });
    this.saveToDisk();
    return { success: true };
  }
  grantMembership(adminUserId, targetUserId, days, reason) {
    if (!this.requireDeveloper(adminUserId)) return { success: false, message: "Admin authorization required." };
    if (!this.users.has(targetUserId)) return { success: false, message: "Driver not found." };
    const cleanReason = String(reason || "").trim();
    if (cleanReason.length < 3) return { success: false, message: "Provide a grant reason." };
    const membership = this.extendMembership(targetUserId, days);
    this.recordAudit(adminUserId, "grant_membership", "membership", targetUserId, cleanReason, { expiresAt: membership.expiresAt });
    this.saveToDisk();
    return { success: true };
  }
  grantCosmeticToUser(adminUserId, targetUserId, cosmeticId, reason) {
    if (!this.requireDeveloper(adminUserId)) return { success: false, message: "Admin authorization required." };
    if (!this.users.has(targetUserId)) return { success: false, message: "Driver not found." };
    if (!getCosmetic(cosmeticId)) return { success: false, message: "Cosmetic not found." };
    const cleanReason = String(reason || "").trim();
    if (cleanReason.length < 3) return { success: false, message: "Provide a grant reason." };
    this.ensureSocialState(targetUserId);
    this.grantCosmetic(targetUserId, cosmeticId, "admin");
    this.recordAudit(adminUserId, "grant_cosmetic", "cosmetic", targetUserId, cleanReason, { cosmeticId });
    this.saveToDisk();
    return { success: true };
  }
  listAuditLog(adminUserId, limit = 100) {
    if (!this.requireDeveloper(adminUserId)) return null;
    return this.auditLogs.slice(0, Math.max(1, Math.min(200, limit)));
  }
  // ==========================================
  // AUTHENTICATION & DRIVER ACCOUNTS
  // ==========================================
  register(payload, isGuest = false) {
    const cleanTag = payload.driverTag.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
    if (!isGuest || cleanTag.length < 4 || !cleanTag.startsWith("GUEST_")) {
      const tagValidation = validateDriverTag(payload.driverTag, payload.email, this.authorizedShortTags);
      if (!tagValidation.valid) {
        return { success: false, message: tagValidation.message || "Invalid driver tag." };
      }
    }
    if (payload.displayName) {
      const nameValidation = validateDisplayName(payload.displayName);
      if (!nameValidation.valid) {
        return { success: false, message: nameValidation.message || "Invalid display name." };
      }
    }
    const tagKey = cleanTag.toLowerCase();
    const existingUserId = this.tagToUserId.get(tagKey);
    if (existingUserId) {
      const existingAccount = this.users.get(existingUserId);
      if (isGuest && existingAccount?.isGuest) {
        const existingProfile = this.profiles.get(existingUserId);
        if (payload.displayName) {
          existingAccount.displayName = payload.displayName;
          if (existingProfile) existingProfile.displayName = payload.displayName;
        }
        if (payload.countryCode) {
          const updatedCountry = payload.countryCode.toUpperCase();
          existingAccount.countryCode = updatedCountry;
          if (existingProfile) existingProfile.countryCode = updatedCountry;
        }
        if (payload.avatarColor) {
          existingAccount.avatarColor = payload.avatarColor;
          if (existingProfile) existingProfile.avatarColor = payload.avatarColor;
        }
        this.ensureSocialState(existingUserId);
        const sessionToken2 = this.createSignedSessionToken(existingAccount);
        this.sessions.set(sessionToken2, existingUserId);
        this.saveToDisk();
        return {
          success: true,
          account: existingAccount,
          profile: existingProfile,
          stats: this.stats.get(existingUserId),
          personalRecords: this.personalRecords.get(existingUserId) || [],
          sessionToken: sessionToken2
        };
      }
      return { success: false, message: `Driver tag "${cleanTag}" is already registered.` };
    }
    const emailKey = (payload.email || "").trim().toLowerCase();
    if (!isGuest && emailKey && this.emailToUserId.has(emailKey)) {
      return { success: false, message: `Email "${payload.email}" is already in use.` };
    }
    const isDev = this.resolveDeveloperGrant(cleanTag, payload.email, isGuest, Boolean(payload.password?.trim()));
    const isEmailVerified = isDev || (payload.verificationCode ? this.verifyEmail(payload.email, payload.verificationCode) : false);
    const userId = `usr_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const now = Date.now();
    const countryCode = (payload.countryCode || "GLOBAL").toUpperCase();
    const account = {
      id: userId,
      driverTag: cleanTag,
      email: payload.email || `${cleanTag.toLowerCase()}@guest.local`,
      emailVerified: isEmailVerified,
      displayName: payload.displayName || cleanTag,
      countryCode,
      avatarColor: payload.avatarColor || (isDev ? "#f59e0b" : "#38bdf8"),
      preferredUnits: payload.preferredUnits || "km/h",
      isGuest,
      isDeveloper: isDev,
      createdAt: now
    };
    const profile = {
      userId,
      driverTag: cleanTag,
      displayName: account.displayName,
      countryCode: account.countryCode,
      avatarColor: account.avatarColor,
      preferredUnits: account.preferredUnits,
      isDeveloper: isDev,
      joinedDate: now
    };
    const initialStats = {
      userId,
      driverTag: cleanTag,
      totalDistanceKm: 0,
      totalLapsCompleted: 0,
      cleanLapsCompleted: 0,
      cleanLapRatio: 100,
      favoriteVehicle: "Porsche 911 RSR-19 (992)",
      favoriteLivery: "Rexy Green #80",
      totalFlightTimeSeconds: 0,
      maxTopSpeedKmh: 0,
      lastActive: now,
      vehiclesDriven: {},
      liveriesUsed: {}
    };
    this.users.set(userId, account);
    this.tagToUserId.set(tagKey, userId);
    if (!isGuest && emailKey) {
      this.emailToUserId.set(emailKey, userId);
    }
    if (payload.password) {
      this.passwords.set(userId, this.hashPassword(payload.password.trim()));
    }
    this.profiles.set(userId, profile);
    this.stats.set(userId, initialStats);
    this.personalRecords.set(userId, []);
    this.ensureSocialState(userId);
    const sessionToken = this.createSignedSessionToken(account);
    this.sessions.set(sessionToken, userId);
    this.saveToDisk();
    return {
      success: true,
      account,
      profile,
      stats: initialStats,
      personalRecords: [],
      sessionToken
    };
  }
  login(payload) {
    const rawKey = (payload.driverTagOrEmail || "").trim();
    const key = rawKey.toLowerCase();
    let userId = this.tagToUserId.get(key) || this.emailToUserId.get(key);
    if (!userId) {
      for (const user of this.users.values()) {
        if (user.driverTag.trim().toLowerCase() === key || user.email && user.email.trim().toLowerCase() === key) {
          userId = user.id;
          break;
        }
      }
    }
    if (!userId) {
      return { success: false, message: "Driver tag or email not found." };
    }
    const account = this.users.get(userId);
    if (!account) {
      return { success: false, message: "Account not found." };
    }
    if (this.deletedUserIds.has(userId)) {
      return { success: false, message: "This account has been deleted." };
    }
    const ban = this.bannedUsers.get(userId);
    if (ban) {
      return { success: false, message: `This account is banned: ${ban.reason}` };
    }
    const storedPassword = this.passwords.get(userId);
    let authenticated = false;
    if (payload.verificationCode) {
      authenticated = this.verifyEmail(account.email, payload.verificationCode);
      if (authenticated) {
        account.emailVerified = true;
      }
    } else if (storedPassword && payload.password) {
      authenticated = this.verifyPassword(payload.password.trim(), storedPassword);
    }
    if (!authenticated) {
      return {
        success: false,
        message: storedPassword ? "Invalid password. (Or log in with a 6-digit email verification code)" : "Invalid or expired email verification code."
      };
    }
    const sessionToken = this.createSignedSessionToken(account);
    this.sessions.set(sessionToken, userId);
    this.saveToDisk();
    return {
      success: true,
      account,
      profile: this.profiles.get(userId),
      stats: this.stats.get(userId),
      personalRecords: this.personalRecords.get(userId) || [],
      sessionToken
    };
  }
  getAccountBySession(token) {
    if (!token || this.revokedTokens.has(token)) {
      return { success: false, message: "Invalid or expired session token." };
    }
    let userId = this.sessions.get(token);
    if (!userId) {
      const restored = this.verifyAndExtractTokenAccount(token);
      if (restored) {
        if (this.deletedUserIds.has(restored.id)) {
          return { success: false, message: "This account has been deleted." };
        }
        if (this.bannedUsers.has(restored.id)) {
          return { success: false, message: "This account has been suspended." };
        }
        userId = restored.id;
        if (!this.users.has(userId)) {
          this.users.set(userId, restored);
          this.tagToUserId.set(restored.driverTag.trim().toLowerCase(), userId);
          if (!restored.isGuest && restored.email) {
            this.emailToUserId.set(restored.email.trim().toLowerCase(), userId);
          }
          this.profiles.set(userId, {
            userId,
            driverTag: restored.driverTag,
            displayName: restored.displayName,
            countryCode: restored.countryCode,
            avatarColor: restored.avatarColor,
            preferredUnits: restored.preferredUnits,
            isDeveloper: restored.isDeveloper,
            joinedDate: restored.createdAt
          });
          this.stats.set(userId, {
            userId,
            driverTag: restored.driverTag,
            totalDistanceKm: 0,
            totalLapsCompleted: 0,
            cleanLapsCompleted: 0,
            cleanLapRatio: 100,
            favoriteVehicle: "Porsche 911 RSR-19 (992)",
            favoriteLivery: "Rexy Green #80",
            totalFlightTimeSeconds: 0,
            maxTopSpeedKmh: 0,
            lastActive: Date.now(),
            vehiclesDriven: {},
            liveriesUsed: {}
          });
          this.personalRecords.set(userId, []);
        }
        this.sessions.set(token, userId);
      }
    }
    if (!userId) {
      return { success: false, message: "Invalid or expired session token." };
    }
    if (this.deletedUserIds.has(userId)) {
      return { success: false, message: "This account has been deleted." };
    }
    const ban = this.bannedUsers.get(userId);
    if (ban) {
      return { success: false, message: `This account is suspended: ${ban.reason}` };
    }
    const account = this.users.get(userId);
    if (!account) {
      return { success: false, message: "User not found." };
    }
    this.ensureSocialState(userId);
    return {
      success: true,
      account,
      profile: this.profiles.get(userId),
      stats: this.stats.get(userId),
      personalRecords: this.personalRecords.get(userId) || [],
      sessionToken: token
    };
  }
  claimGuestAccount(payload) {
    const guestKey = payload.guestTag.trim().toLowerCase();
    const guestUserId = this.tagToUserId.get(guestKey);
    const cleanNewTag = payload.newDriverTag.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
    const tagValidation = validateDriverTag(payload.newDriverTag, payload.email, this.authorizedShortTags);
    if (!tagValidation.valid) {
      return { success: false, message: tagValidation.message || "Invalid driver tag." };
    }
    if (payload.displayName) {
      const nameValidation = validateDisplayName(payload.displayName);
      if (!nameValidation.valid) {
        return { success: false, message: nameValidation.message || "Invalid display name." };
      }
    }
    const newTagKey = cleanNewTag.toLowerCase();
    if (newTagKey !== guestKey && this.tagToUserId.has(newTagKey)) {
      return { success: false, message: `Driver tag "${cleanNewTag}" is already taken.` };
    }
    const emailKey = payload.email.trim().toLowerCase();
    if (this.emailToUserId.has(emailKey)) {
      return { success: false, message: `Email "${payload.email}" is already registered.` };
    }
    let userId = guestUserId;
    let existingStats;
    let existingRecords = [];
    if (userId) {
      existingStats = this.stats.get(userId);
      existingRecords = this.personalRecords.get(userId) || [];
      this.tagToUserId.delete(guestKey);
    } else {
      userId = `usr_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    }
    const isDev = this.resolveDeveloperGrant(cleanNewTag, payload.email, false, Boolean(payload.password?.trim()));
    const countryCode = (payload.countryCode || "GLOBAL").toUpperCase();
    const isEmailVerified = isDev || (payload.verificationCode ? this.verifyEmail(payload.email, payload.verificationCode) : false);
    const now = Date.now();
    const account = {
      id: userId,
      driverTag: cleanNewTag,
      email: payload.email,
      emailVerified: isEmailVerified,
      displayName: payload.displayName || cleanNewTag,
      countryCode,
      avatarColor: payload.avatarColor || (isDev ? "#f59e0b" : "#10b981"),
      preferredUnits: payload.preferredUnits || "km/h",
      isGuest: false,
      isDeveloper: isDev,
      createdAt: now
    };
    const profile = {
      userId,
      driverTag: cleanNewTag,
      displayName: account.displayName,
      countryCode: account.countryCode,
      avatarColor: account.avatarColor,
      preferredUnits: account.preferredUnits,
      isDeveloper: isDev,
      joinedDate: now
    };
    const stats = existingStats ? { ...existingStats, userId, driverTag: cleanNewTag, lastActive: now } : {
      userId,
      driverTag: cleanNewTag,
      totalDistanceKm: 0,
      totalLapsCompleted: 0,
      cleanLapsCompleted: 0,
      cleanLapRatio: 100,
      favoriteVehicle: "Porsche 911 RSR-19 (992)",
      favoriteLivery: "Rexy Green #80",
      totalFlightTimeSeconds: 0,
      maxTopSpeedKmh: 0,
      lastActive: now,
      vehiclesDriven: {},
      liveriesUsed: {}
    };
    this.users.set(userId, account);
    this.tagToUserId.set(newTagKey, userId);
    this.emailToUserId.set(emailKey, userId);
    if (payload.password) {
      this.passwords.set(userId, this.hashPassword(payload.password.trim()));
    }
    this.profiles.set(userId, profile);
    this.stats.set(userId, stats);
    this.personalRecords.set(userId, existingRecords);
    this.ensureSocialState(userId);
    for (const [circuitId, entries] of this.leaderboards.entries()) {
      let modified = false;
      for (const entry of entries) {
        if (entry.userId === userId || entry.id.startsWith(`${userId}_`)) {
          entry.driverTag = cleanNewTag;
          entry.displayName = account.displayName;
          entry.countryCode = account.countryCode;
          entry.avatarColor = account.avatarColor;
          modified = true;
        }
      }
      if (modified) {
        this.leaderboards.set(circuitId, entries);
      }
    }
    const sessionToken = this.createSignedSessionToken(account);
    this.sessions.set(sessionToken, userId);
    this.saveToDisk();
    return {
      success: true,
      account,
      profile,
      stats,
      personalRecords: existingRecords,
      sessionToken
    };
  }
  // ==========================================
  // DRIVER ACTIVITY & TELEMETRY STATS
  // ==========================================
  updateDriverActivity(driverTag, deltaKm, lapCompleted, isCleanLap, vehicleId, liveryName, flightTimeDeltaSeconds, currentSpeedKmh, rewardUserId) {
    const key = driverTag.trim().toLowerCase();
    const userId = this.tagToUserId.get(key);
    if (!userId) return null;
    const stats = this.stats.get(userId);
    if (!stats) return null;
    stats.totalDistanceKm = Math.round((stats.totalDistanceKm + deltaKm) * 100) / 100;
    stats.totalFlightTimeSeconds = Math.round((stats.totalFlightTimeSeconds + flightTimeDeltaSeconds) * 10) / 10;
    if (currentSpeedKmh > stats.maxTopSpeedKmh) {
      stats.maxTopSpeedKmh = Math.round(currentSpeedKmh * 10) / 10;
    }
    if (lapCompleted) {
      stats.totalLapsCompleted += 1;
      if (isCleanLap) {
        stats.cleanLapsCompleted += 1;
      }
      stats.cleanLapRatio = Math.round(stats.cleanLapsCompleted / stats.totalLapsCompleted * 100);
    }
    if (vehicleId) {
      stats.vehiclesDriven[vehicleId] = (stats.vehiclesDriven[vehicleId] || 0) + deltaKm;
      let topVehicle = stats.favoriteVehicle;
      let maxDist = 0;
      for (const [vId, d] of Object.entries(stats.vehiclesDriven)) {
        if (d > maxDist) {
          maxDist = d;
          topVehicle = vId;
        }
      }
      stats.favoriteVehicle = topVehicle;
    }
    if (liveryName) {
      stats.liveriesUsed[liveryName] = (stats.liveriesUsed[liveryName] || 0) + 1;
      let topLivery = stats.favoriteLivery;
      let maxCount = 0;
      for (const [lName, c] of Object.entries(stats.liveriesUsed)) {
        if (c > maxCount) {
          maxCount = c;
          topLivery = lName;
        }
      }
      stats.favoriteLivery = topLivery;
    }
    stats.lastActive = Date.now();
    this.stats.set(userId, stats);
    if (rewardUserId === userId) {
      const creditedDistanceKm = Math.min(Math.max(0, deltaKm), MAX_CREDITED_DISTANCE_KM_PER_REQUEST);
      const distanceCredits = Math.round(creditedDistanceKm * 20);
      if (distanceCredits > 0) this.addCurrency(userId, "credits", distanceCredits, "driving_distance");
      if (lapCompleted) {
        this.addCurrency(userId, "credits", 150, "clean_lap");
        if (isCleanLap) this.addCurrency(userId, "credits", 50, "clean_lap");
      }
    }
    this.refreshAchievementBadges(userId);
    this.saveToDisk();
    return stats;
  }
  getDriverProfile(driverTag) {
    const key = driverTag.trim().toLowerCase();
    const userId = this.tagToUserId.get(key);
    if (!userId) return null;
    return {
      account: this.users.get(userId),
      profile: this.profiles.get(userId),
      stats: this.stats.get(userId),
      personalRecords: this.personalRecords.get(userId) || []
    };
  }
  // ==========================================
  // SERVERLESS ANTI-CHEAT & LAP SUBMISSION
  // ==========================================
  submitLap(submission) {
    if (isAutoGeneratedGuestTag(submission.driverTag)) {
      return {
        accepted: false,
        reason: "Set a driver tag or create an account in DRIVER to save laps.",
        newPersonalBest: false,
        newWorldRecord: false
      };
    }
    const tagKey = submission.driverTag.trim().toLowerCase();
    if (submission.sessionToken) {
      const session2 = this.getAccountBySession(submission.sessionToken);
      if (!session2.success || !session2.account) {
        return { accepted: false, reason: "Invalid or expired lap submission session.", newPersonalBest: false, newWorldRecord: false };
      }
      if (session2.account.driverTag.trim().toLowerCase() !== tagKey) {
        return { accepted: false, reason: "Lap driverTag does not match the signed-in account.", newPersonalBest: false, newWorldRecord: false };
      }
    }
    let userId = this.tagToUserId.get(tagKey);
    if (!userId) {
      const reg = this.register({ driverTag: submission.driverTag, email: "" }, true);
      if (!reg.account) {
        return { accepted: false, reason: "Could not register guest driver.", newPersonalBest: false, newWorldRecord: false };
      }
      userId = reg.account.id;
    }
    const account = this.users.get(userId);
    if (this.bannedUsers.has(userId) || this.deletedUserIds.has(userId)) {
      return {
        accepted: false,
        reason: "This driver account is suspended or deleted and cannot submit laps.",
        newPersonalBest: false,
        newWorldRecord: false
      };
    }
    const circuitId = (submission.circuitId || "nordschleife").toLowerCase();
    const bounds = CIRCUIT_HOMOLOGATION[circuitId];
    if (!bounds) {
      return {
        accepted: false,
        reason: "Anti-Cheat: Unknown circuit.",
        newPersonalBest: false,
        newWorldRecord: false
      };
    }
    if (!submission.isLapValid) {
      return {
        accepted: false,
        reason: "Anti-Cheat: Lap is marked invalid (wall collision, cut track, or recovery respawn).",
        newPersonalBest: false,
        newWorldRecord: false
      };
    }
    if (bounds.sectorCount === 0) {
      return {
        accepted: false,
        reason: "Anti-Cheat: This circuit does not support timed lap submissions.",
        newPersonalBest: false,
        newWorldRecord: false
      };
    }
    if (!submission.sectorSplitsMs || submission.sectorSplitsMs.length !== bounds.sectorCount || submission.sectorSplitsMs.some((sectorMs) => !Number.isFinite(sectorMs) || sectorMs <= 0)) {
      return {
        accepted: false,
        reason: `Anti-Cheat: Expected ${bounds.sectorCount} positive sector checkpoint splits for ${bounds.name}.`,
        newPersonalBest: false,
        newWorldRecord: false
      };
    }
    const sectorSum = submission.sectorSplitsMs.reduce((sum, s) => sum + s, 0);
    const sectorDelta = Math.abs(sectorSum - submission.totalLapTimeMs);
    if (sectorDelta > 50) {
      return {
        accepted: false,
        reason: `Anti-Cheat: Sector timing non-monotonic. Sum of sectors (${sectorSum.toFixed(1)}ms) does not equal total lap time (${submission.totalLapTimeMs.toFixed(1)}ms). Delta: ${sectorDelta.toFixed(1)}ms.`,
        newPersonalBest: false,
        newWorldRecord: false
      };
    }
    const avgSpeedKmh = computeLapAverageSpeedKmh(circuitId, submission.totalLapTimeMs);
    if (bounds) {
      if (submission.totalLapTimeMs < bounds.minPlausibleLapTimeMs) {
        return {
          accepted: false,
          reason: `Anti-Cheat: Lap time (${(submission.totalLapTimeMs / 1e3).toFixed(2)}s) exceeds physical minimum homologation threshold (${(bounds.minPlausibleLapTimeMs / 1e3).toFixed(2)}s) for ${bounds.name}.`,
          newPersonalBest: false,
          newWorldRecord: false
        };
      }
      if (avgSpeedKmh !== null && avgSpeedKmh > bounds.maxPlausibleAverageSpeedKmh) {
        return {
          accepted: false,
          reason: `Anti-Cheat: Average speed (${avgSpeedKmh.toFixed(1)} km/h) exceeds physical limit (${bounds.maxPlausibleAverageSpeedKmh} km/h).`,
          newPersonalBest: false,
          newWorldRecord: false
        };
      }
    }
    if (submission.topSpeedKmh > 415) {
      return {
        accepted: false,
        reason: `Anti-Cheat: Recorded top speed (${submission.topSpeedKmh.toFixed(1)} km/h) exceeds homologated speed envelope.`,
        newPersonalBest: false,
        newWorldRecord: false
      };
    }
    if (submission.ghostTrajectory && submission.ghostTrajectory.length > 0) {
      const frames = submission.ghostTrajectory;
      if (frames.length < 5) {
        return {
          accepted: false,
          reason: "Anti-Cheat: Ghost trajectory frame count insufficient for verification.",
          newPersonalBest: false,
          newWorldRecord: false
        };
      }
      for (let i = 1; i < frames.length; i++) {
        if (frames[i].timeMs < frames[i - 1].timeMs) {
          return {
            accepted: false,
            reason: "Anti-Cheat: Ghost trajectory contains backwards timestamp regression.",
            newPersonalBest: false,
            newWorldRecord: false
          };
        }
      }
    }
    let userRecords = this.personalRecords.get(userId) || [];
    const existingRecIdx = userRecords.findIndex(
      (r) => r.circuitId === circuitId && r.vehicleId === submission.vehicleId && r.weather === submission.weather
    );
    let newPersonalBest = false;
    if (existingRecIdx >= 0) {
      if (submission.totalLapTimeMs < userRecords[existingRecIdx].bestLapTimeMs) {
        userRecords[existingRecIdx].bestLapTimeMs = submission.totalLapTimeMs;
        userRecords[existingRecIdx].sectorSplitsMs = submission.sectorSplitsMs;
        userRecords[existingRecIdx].sectorLayoutVersion = SECTOR_LAYOUT_VERSION;
        userRecords[existingRecIdx].topSpeedKmh = Math.max(userRecords[existingRecIdx].topSpeedKmh, submission.topSpeedKmh);
        userRecords[existingRecIdx].achievedAt = Date.now();
        newPersonalBest = true;
      }
    } else {
      userRecords.push({
        circuitId,
        vehicleId: submission.vehicleId,
        weather: submission.weather,
        bestLapTimeMs: submission.totalLapTimeMs,
        sectorSplitsMs: submission.sectorSplitsMs,
        sectorLayoutVersion: SECTOR_LAYOUT_VERSION,
        topSpeedKmh: submission.topSpeedKmh,
        achievedAt: Date.now()
      });
      newPersonalBest = true;
    }
    this.personalRecords.set(userId, userRecords);
    let board = this.leaderboards.get(circuitId) || [];
    const vehicleClass = (submission.vehicleClass || "GTE").trim() || "GTE";
    const classKey = normalizeClassKey(vehicleClass);
    const entryId = `${userId}_${circuitId}_${classKey}`;
    const existingEntryIdx = board.findIndex(
      (e) => e.id === entryId || e.driverTag.trim().toLowerCase() === account.driverTag.toLowerCase() && normalizeClassKey(e.vehicleClass) === classKey
    );
    const vehicleName = (() => {
      if (submission.vehicleId.includes("rsr")) return "Porsche 911 RSR-19 (992)";
      try {
        return VehicleRegistry.getVehicle(submission.vehicleId).name;
      } catch {
        return submission.vehicleId;
      }
    })();
    const newEntry = {
      rank: 1,
      id: entryId,
      userId,
      driverTag: account.driverTag,
      displayName: account.displayName,
      countryCode: account.countryCode,
      avatarColor: account.avatarColor,
      circuitId,
      vehicleId: submission.vehicleId,
      vehicleName,
      vehicleClass,
      weather: submission.weather || "clear",
      inputCategory: submission.inputCategory || "keyboard",
      lapTimeMs: submission.totalLapTimeMs,
      lapTimeFormatted: formatLapTime(submission.totalLapTimeMs),
      deltaToLeaderMs: 0,
      sectorSplitsMs: submission.sectorSplitsMs,
      sectorLayoutVersion: SECTOR_LAYOUT_VERSION,
      topSpeedKmh: submission.topSpeedKmh,
      averageSpeedKmh: avgSpeedKmh ?? void 0,
      timestamp: Date.now(),
      hasGhostTrajectory: !!(submission.ghostTrajectory && submission.ghostTrajectory.length > 0)
    };
    const previousOverallLeaderTimeMs = board.length > 0 ? board[0].lapTimeMs : Infinity;
    const previousClassLeaderTimeMs = board.filter((e) => normalizeClassKey(e.vehicleClass) === classKey).reduce((min, e) => Math.min(min, e.lapTimeMs), Infinity);
    let improvedBoardEntry = false;
    if (existingEntryIdx >= 0) {
      if (submission.totalLapTimeMs < board[existingEntryIdx].lapTimeMs) {
        board[existingEntryIdx] = newEntry;
        improvedBoardEntry = true;
      }
    } else {
      board.push(newEntry);
      improvedBoardEntry = true;
    }
    board.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
    const leaderTime = board[0].lapTimeMs;
    board.forEach((entry, idx) => {
      entry.rank = idx + 1;
      entry.deltaToLeaderMs = Math.round(entry.lapTimeMs - leaderTime);
    });
    this.leaderboards.set(circuitId, board);
    const updatedEntry = board.find(
      (e) => e.id === entryId || e.driverTag.trim().toLowerCase() === account.driverTag.toLowerCase() && normalizeClassKey(e.vehicleClass) === classKey
    );
    const leaderboardRank = updatedEntry ? updatedEntry.rank : board.length;
    const classBoard = board.filter((e) => normalizeClassKey(e.vehicleClass) === classKey);
    const classRank = classBoard.findIndex(
      (e) => e.id === entryId || e.driverTag.trim().toLowerCase() === account.driverTag.toLowerCase() && normalizeClassKey(e.vehicleClass) === classKey
    ) + 1;
    const classWorldRecord = improvedBoardEntry && classRank === 1 && submission.totalLapTimeMs < previousClassLeaderTimeMs;
    const overallWorldRecord = improvedBoardEntry && leaderboardRank === 1 && submission.totalLapTimeMs < previousOverallLeaderTimeMs;
    const isWorldRecord = classWorldRecord;
    const canonicalBucket = normalizeLeaderboardClassBucket(vehicleClass);
    const bucketBoard = board.filter(
      (e) => normalizeLeaderboardClassBucket(e.vehicleClass) === canonicalBucket
    );
    const bucketRank = bucketBoard.findIndex((e) => e.id === entryId) + 1;
    const compactedGhost = submission.ghostTrajectory && submission.ghostTrajectory.length >= 5 ? compactGhostTrajectory(submission.ghostTrajectory, 600) : null;
    if (improvedBoardEntry && updatedEntry) {
      if (bucketRank > 0 && bucketRank <= MAX_STORED_GHOSTS_PER_CLASS && compactedGhost) {
        this.entryGhosts.set(this.entryGhostKey(circuitId, entryId), compactedGhost);
        updatedEntry.hasGhostTrajectory = true;
      } else {
        this.entryGhosts.delete(this.entryGhostKey(circuitId, entryId));
        updatedEntry.hasGhostTrajectory = false;
      }
    }
    bucketBoard.forEach((entry, idx) => {
      if (idx + 1 > MAX_STORED_GHOSTS_PER_CLASS && entry.hasGhostTrajectory) {
        this.entryGhosts.delete(this.entryGhostKey(circuitId, entry.id));
        entry.hasGhostTrajectory = false;
      }
    });
    if (isWorldRecord && compactedGhost) {
      const wrKey = `${circuitId}_${vehicleClass}_${submission.weather || "clear"}`;
      this.wrGhosts.set(wrKey, compactedGhost);
    }
    const session = submission.sessionToken ? this.getAccountBySession(submission.sessionToken) : null;
    if (session?.success && session.account?.id === userId) {
      if (newPersonalBest) this.addCurrency(userId, "credits", 250, "personal_best", entryId);
      if (isWorldRecord) this.addCurrency(userId, "credits", 500, "world_record", entryId);
    }
    this.refreshAchievementBadges(userId);
    this.saveToDisk();
    return {
      accepted: true,
      newPersonalBest,
      newWorldRecord: isWorldRecord,
      classWorldRecord,
      overallWorldRecord,
      leaderboardRank,
      deltaToLeaderMs: updatedEntry ? updatedEntry.deltaToLeaderMs : 0,
      entry: updatedEntry
    };
  }
  // ==========================================
  // MULTI-DIMENSIONAL LEADERBOARD QUERIES
  // ==========================================
  queryLeaderboard(filter) {
    const circuitId = (filter.circuitId || "nordschleife").toLowerCase();
    let board = [...this.leaderboards.get(circuitId) || []];
    if (filter.vehicleClass && filter.vehicleClass !== "all") {
      const targetBucket = normalizeLeaderboardClassBucket(filter.vehicleClass);
      board = board.filter((e) => normalizeLeaderboardClassBucket(e.vehicleClass) === targetBucket);
    }
    if (filter.weather && filter.weather !== "all") {
      const targetWeather = filter.weather.toLowerCase();
      board = board.filter((e) => e.weather.toLowerCase() === targetWeather);
    }
    if (filter.inputCategory && filter.inputCategory !== "all") {
      board = board.filter((e) => e.inputCategory === filter.inputCategory);
    }
    board.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
    if (filter.classLeadersOnly && (!filter.vehicleClass || filter.vehicleClass === "all")) {
      const seenBuckets = /* @__PURE__ */ new Set();
      board = board.filter((entry) => {
        const bucket = normalizeLeaderboardClassBucket(entry.vehicleClass);
        if (seenBuckets.has(bucket)) return false;
        seenBuckets.add(bucket);
        return true;
      });
    }
    if (board.length > 0) {
      const filteredLeaderTime = board[0].lapTimeMs;
      board = board.map((entry, idx) => ({
        ...entry,
        rank: idx + 1,
        deltaToLeaderMs: Math.round(entry.lapTimeMs - filteredLeaderTime)
      }));
    }
    const total = board.length;
    const offset = filter.offset || 0;
    const limit = Math.min(filter.limit || 25, 25);
    const paged = board.slice(offset, offset + limit).map((entry) => this.enrichLeaderboardEntry(entry));
    return { total, entries: paged };
  }
  isRegisteredNonGuestAccount(driverTag) {
    const tagKey = (driverTag || "").trim().toLowerCase();
    const userId = this.tagToUserId.get(tagKey);
    if (!userId) return false;
    const acc = this.users.get(userId);
    return Boolean(acc && !acc.isGuest);
  }
  issueGuestSessionToken(driverTag) {
    const tagKey = driverTag.trim().toLowerCase();
    const userId = this.tagToUserId.get(tagKey);
    if (!userId) return null;
    const account = this.users.get(userId);
    if (!account || !account.isGuest) return null;
    const sessionToken = this.createSignedSessionToken(account);
    this.sessions.set(sessionToken, userId);
    this.saveToDisk();
    return sessionToken;
  }
  mergeSharedLeaderboardEntries(circuitId, remoteEntries) {
    if (!Array.isArray(remoteEntries) || remoteEntries.length === 0) return;
    const cid = (circuitId || "nordschleife").toLowerCase();
    const board = [...this.leaderboards.get(cid) || []];
    for (const remote of remoteEntries) {
      if (!remote || !remote.driverTag) continue;
      const tagKey = remote.driverTag.trim().toLowerCase();
      const classKey = normalizeClassKey(remote.vehicleClass);
      const idx = board.findIndex(
        (existing) => existing.id === remote.id || existing.driverTag.trim().toLowerCase() === tagKey && normalizeClassKey(existing.vehicleClass) === classKey
      );
      if (idx >= 0) {
        if (remote.lapTimeMs < board[idx].lapTimeMs) {
          board[idx] = { ...remote };
        }
      } else {
        board.push({ ...remote });
      }
    }
    board.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
    if (board.length > 0) {
      const leaderTime = board[0].lapTimeMs;
      board.forEach((entry, index) => {
        entry.rank = index + 1;
        entry.deltaToLeaderMs = Math.round(entry.lapTimeMs - leaderTime);
      });
    }
    this.leaderboards.set(cid, board);
  }
  // ==========================================
  // WORLD RECORD GHOST RETRIEVAL
  // ==========================================
  getWorldRecordGhost(circuitId, vehicleClass = "GTE", weather = "clear") {
    const cid = circuitId.toLowerCase();
    const wrKey = `${cid}_${vehicleClass}_${weather}`;
    let frames = this.wrGhosts.get(wrKey);
    if (!frames || frames.length === 0) {
      for (const [key, f] of this.wrGhosts.entries()) {
        if (key.startsWith(cid) && f.length > 0) {
          frames = f;
          break;
        }
      }
    }
    if (!frames || frames.length === 0) {
      return null;
    }
    const board = this.leaderboards.get(cid) || [];
    const leader = board[0];
    return {
      hasGhost: true,
      circuitId: cid,
      vehicleClass,
      weather,
      lapTimeMs: leader ? leader.lapTimeMs : frames[frames.length - 1]?.timeMs || 0,
      driverTag: leader ? leader.driverTag : "",
      keyframes: frames
    };
  }
  // ==========================================
  // AUTOMATED PHONE CONTROLLER DEVICE PAIRING
  // ==========================================
  createPairingSession(driverTag, hostIp = "localhost", preferredToken) {
    const cleanTag = driverTag.trim().toUpperCase();
    const cleanPreferred = (preferredToken || "").replace(/[\s-]+/g, "").trim();
    const now = Date.now();
    let pairToken = "";
    let preservePaired = false;
    if (/^\d{6}$/.test(cleanPreferred)) {
      const existing = this.pairingTokens.get(cleanPreferred);
      if (!existing || now > existing.expiresAt || existing.driverTag === cleanTag) {
        pairToken = cleanPreferred;
        preservePaired = Boolean(
          existing && now <= existing.expiresAt && existing.driverTag === cleanTag && existing.paired
        );
      }
    }
    if (!pairToken) {
      for (let attempt = 0; attempt < 1e3; attempt++) {
        const candidate = Math.floor(1e5 + Math.random() * 9e5).toString();
        if (!this.pairingTokens.has(candidate)) {
          pairToken = candidate;
          break;
        }
      }
    }
    if (!pairToken) {
      throw new Error("Unable to allocate a unique pairing token.");
    }
    const tokenObj = {
      pairToken,
      driverTag: cleanTag,
      hostIp,
      createdAt: now,
      expiresAt: now + 15 * 60 * 1e3,
      // 15 minutes validity
      paired: preservePaired
    };
    this.pairingTokens.set(pairToken, tokenObj);
    return tokenObj;
  }
  upsertPairingSession(tokenObj) {
    this.pairingTokens.set(tokenObj.pairToken, tokenObj);
  }
  verifyPairingSession(pairToken, driverTag) {
    const tokenObj = this.pairingTokens.get(pairToken);
    if (!tokenObj) {
      return { success: false, message: "Invalid pairing token." };
    }
    if (Date.now() > tokenObj.expiresAt) {
      this.pairingTokens.delete(pairToken);
      return { success: false, message: "Pairing token has expired." };
    }
    if (driverTag && tokenObj.driverTag !== driverTag.trim().toUpperCase()) {
      return { success: false, message: "Driver tag does not match host pairing session." };
    }
    tokenObj.paired = true;
    this.pairingTokens.set(pairToken, tokenObj);
    return { success: true, tokenObj };
  }
  checkPairingStatus(pairToken) {
    const tokenObj = this.pairingTokens.get(pairToken);
    if (!tokenObj) return { known: false, paired: false };
    if (Date.now() > tokenObj.expiresAt) {
      this.pairingTokens.delete(pairToken);
      return { known: false, paired: false };
    }
    return {
      known: true,
      paired: tokenObj.paired,
      driverTag: tokenObj.driverTag,
      expiresAt: tokenObj.expiresAt
    };
  }
  // ==========================================
  // EMERGENCY PHASE II-A: SERVERLESS WEBRTC SIGNALING
  // ==========================================
  joinSignalRoom(roomCode, peerId, driverTag = "RSR_RACER", isHost = false, roomConfig) {
    const code = (roomCode || "4821").trim().toUpperCase();
    let room = this.signalRooms.get(code);
    const now = Date.now();
    if (!room) {
      room = {
        roomCode: code,
        circuit: "spa_francorchamps",
        sessionStage: "lobby",
        lapCount: 3,
        maxDrivers: 10,
        collisionEnabled: false,
        isPublic: false,
        peers: /* @__PURE__ */ new Map(),
        peerInboxes: /* @__PURE__ */ new Map(),
        lastActivity: now
      };
      this.signalRooms.set(code, room);
    }
    room.lastActivity = now;
    for (const [id, peer] of room.peers.entries()) {
      if (id !== peerId && now - peer.lastSeen > SIGNAL_STALE_PEER_MS) {
        room.peers.delete(id);
        room.peerInboxes.delete(id);
      }
    }
    if (room.peers.size === 0) {
      room.sessionStage = "lobby";
    }
    if (room.sessionStage && room.sessionStage !== "lobby" && room.sessionStage !== "paddock" && !room.peers.has(peerId)) {
      return {
        success: false,
        inProgress: true,
        message: `Session is currently in progress (${room.sessionStage.toUpperCase()}). Please wait for the host to restart or finish the race.`,
        roomCode: code,
        peerId,
        isHost: false,
        activePeers: Array.from(room.peers.keys()),
        circuit: room.circuit,
        sessionStage: room.sessionStage,
        lapCount: room.lapCount,
        collisionEnabled: room.collisionEnabled,
        maxDrivers: room.maxDrivers,
        isPublic: room.isPublic
      };
    }
    const hostPeer = Array.from(room.peers.values()).find((p) => p.isHost);
    const existingPeer = room.peers.get(peerId);
    if (isHost && hostPeer && hostPeer.peerId !== peerId) {
      return {
        success: false,
        message: "That room code is already in use. Generate another room or join as a driver.",
        roomCode: code,
        peerId,
        isHost: false,
        activePeers: Array.from(room.peers.keys()),
        circuit: room.circuit,
        sessionStage: room.sessionStage,
        lapCount: room.lapCount,
        collisionEnabled: room.collisionEnabled,
        maxDrivers: room.maxDrivers,
        isPublic: room.isPublic
      };
    }
    if (!existingPeer && room.peers.size >= room.maxDrivers) {
      return {
        success: false,
        message: `This room is full (${room.maxDrivers} drivers).`,
        roomCode: code,
        peerId,
        isHost: false,
        activePeers: Array.from(room.peers.keys()),
        circuit: room.circuit,
        sessionStage: room.sessionStage,
        lapCount: room.lapCount,
        collisionEnabled: room.collisionEnabled,
        maxDrivers: room.maxDrivers,
        isPublic: room.isPublic
      };
    }
    const hostExists = Array.from(room.peers.values()).some((p) => p.isHost);
    const actualHost = existingPeer?.isHost || isHost || !hostExists;
    if (isHost && roomConfig && (room.peers.size === 0 || existingPeer?.isHost)) {
      if (roomConfig.circuit) room.circuit = String(roomConfig.circuit);
      if (typeof roomConfig.lapCount === "number" && Number.isFinite(roomConfig.lapCount)) {
        room.lapCount = Math.max(1, Math.floor(roomConfig.lapCount));
      }
      if (typeof roomConfig.collisionEnabled === "boolean") {
        room.collisionEnabled = roomConfig.collisionEnabled;
      }
      if (typeof roomConfig.isPublic === "boolean") {
        room.isPublic = roomConfig.isPublic;
      }
      if (typeof roomConfig.maxDrivers === "number" && Number.isFinite(roomConfig.maxDrivers)) {
        room.maxDrivers = Math.max(room.peers.size + (existingPeer ? 0 : 1), Math.max(2, Math.min(16, Math.floor(roomConfig.maxDrivers))));
      }
      if (roomConfig.sessionStage && VALID_SIGNAL_STAGES.has(roomConfig.sessionStage)) {
        room.sessionStage = roomConfig.sessionStage;
      }
    }
    room.peers.set(peerId, {
      peerId,
      driverTag,
      isHost: actualHost,
      lastSeen: now
    });
    if (!room.peerInboxes.has(peerId)) {
      room.peerInboxes.set(peerId, []);
    }
    const existingPeers = [];
    for (const otherPeerId of room.peers.keys()) {
      if (otherPeerId !== peerId) {
        existingPeers.push(otherPeerId);
        const inbox = room.peerInboxes.get(otherPeerId);
        if (inbox) {
          inbox.push({
            id: `msg_${now}_${Math.random().toString(36).substring(2, 7)}`,
            roomCode: code,
            from: peerId,
            to: otherPeerId,
            type: "peer_joined",
            payload: { peerId, driverTag, isHost: actualHost },
            timestamp: now
          });
        }
      }
    }
    const peerDetails = Array.from(room.peers.values()).filter((p) => p.peerId !== peerId).map((p) => ({
      peerId: p.peerId,
      driverTag: p.driverTag || p.peerId,
      isHost: p.isHost
    }));
    return {
      success: true,
      roomCode: code,
      peerId,
      isHost: actualHost,
      activePeers: existingPeers,
      peerDetails,
      circuit: room.circuit,
      sessionStage: room.sessionStage,
      lapCount: room.lapCount,
      collisionEnabled: room.collisionEnabled,
      maxDrivers: room.maxDrivers,
      isPublic: room.isPublic
    };
  }
  sendSignalMessage(roomCode, from, to, type, payload) {
    const code = (roomCode || "").trim().toUpperCase();
    let room = this.signalRooms.get(code);
    if (!room) {
      room = {
        roomCode: code,
        circuit: "spa_francorchamps",
        sessionStage: "lobby",
        lapCount: 3,
        maxDrivers: 10,
        collisionEnabled: false,
        isPublic: false,
        peers: /* @__PURE__ */ new Map(),
        peerInboxes: /* @__PURE__ */ new Map(),
        lastActivity: Date.now()
      };
      this.signalRooms.set(code, room);
    }
    const now = Date.now();
    room.lastActivity = now;
    const sender = room.peers.get(from);
    const canControlSession = !!sender?.isHost;
    const config = payload?.config ?? payload;
    const applyRoomConfig = () => {
      if (!config) return;
      if (config.circuit) room.circuit = config.circuit;
      if (typeof config.lapCount === "number") room.lapCount = config.lapCount;
      if (typeof config.collisionEnabled === "boolean") room.collisionEnabled = config.collisionEnabled;
      if (typeof config.isPublic === "boolean") room.isPublic = config.isPublic;
      if (typeof config.maxDrivers === "number") {
        room.maxDrivers = Math.max(room.peers.size, Math.max(2, Math.min(16, Math.floor(config.maxDrivers))));
      }
    };
    if (type === "lobby_config_update" && config && canControlSession) {
      applyRoomConfig();
      if (config.sessionStage) room.sessionStage = config.sessionStage;
    } else if (type === "race_start_qualifying" && canControlSession) {
      applyRoomConfig();
      room.sessionStage = "qualifying";
    } else if (type === "race_start_launch" && canControlSession) {
      applyRoomConfig();
      room.sessionStage = "race";
    } else if (type === "lobby_stage_reset" && canControlSession) {
      room.sessionStage = "lobby";
    }
    const msg = {
      id: `msg_${now}_${Math.random().toString(36).substring(2, 8)}`,
      roomCode: code,
      from,
      to,
      type,
      payload,
      timestamp: now
    };
    const pushToInbox = (inbox) => {
      if (type === "peer_pose_relay" || type === "race_timing_update" || type === "race_timing_snapshot" || type === "ai_field_frame") {
        const prevIdx = inbox.findIndex((entry) => entry.type === type && entry.from === from);
        if (prevIdx >= 0) {
          inbox[prevIdx] = msg;
          return;
        }
      }
      inbox.push(msg);
      if (inbox.length > 128) inbox.splice(0, inbox.length - 128);
    };
    let count = 0;
    if (to && to !== "all") {
      let inbox = room.peerInboxes.get(to);
      if (!inbox) {
        inbox = [];
        room.peerInboxes.set(to, inbox);
      }
      pushToInbox(inbox);
      count++;
    } else {
      for (const [peerId, inbox] of room.peerInboxes.entries()) {
        if (peerId !== from) {
          pushToInbox(inbox);
          count++;
        }
      }
    }
    return { success: true, deliveredTo: count };
  }
  ensureSignalHost(room) {
    const existingHost = Array.from(room.peers.values()).find((peer) => peer.isHost);
    if (existingHost) return existingHost.peerId;
    const nextHost = room.peers.values().next().value;
    if (!nextHost) return null;
    nextHost.isHost = true;
    const now = Date.now();
    for (const inbox of room.peerInboxes.values()) {
      inbox.push({
        id: `msg_${now}_${Math.random().toString(36).substring(2, 7)}`,
        roomCode: room.roomCode,
        from: nextHost.peerId,
        to: "",
        type: "host_changed",
        payload: { hostPeerId: nextHost.peerId },
        timestamp: now
      });
    }
    return nextHost.peerId;
  }
  leaveSignalRoom(roomCode, peerId) {
    const code = (roomCode || "").trim().toUpperCase();
    const room = this.signalRooms.get(code);
    if (!room) return { success: true, remainingPeers: 0 };
    room.peers.delete(peerId);
    room.peerInboxes.delete(peerId);
    const now = Date.now();
    room.lastActivity = now;
    for (const [otherId, inbox] of room.peerInboxes.entries()) {
      inbox.push({
        id: `msg_${now}_${Math.random().toString(36).substring(2, 7)}`,
        roomCode: code,
        from: peerId,
        to: otherId,
        type: "webrtc_peer_left",
        payload: { peerId },
        timestamp: now
      });
    }
    if (room.peers.size === 0) {
      this.signalRooms.delete(code);
      return { success: true, remainingPeers: 0 };
    }
    this.ensureSignalHost(room);
    return { success: true, remainingPeers: room.peers.size };
  }
  pollSignalMessages(roomCode, peerId) {
    const code = (roomCode || "").trim().toUpperCase();
    let room = this.signalRooms.get(code);
    if (!room) {
      room = {
        roomCode: code,
        circuit: "spa_francorchamps",
        sessionStage: "lobby",
        lapCount: 3,
        maxDrivers: 10,
        collisionEnabled: false,
        isPublic: false,
        peers: /* @__PURE__ */ new Map(),
        peerInboxes: /* @__PURE__ */ new Map(),
        lastActivity: Date.now()
      };
      this.signalRooms.set(code, room);
    }
    const now = Date.now();
    room.lastActivity = now;
    let peer = room.peers.get(peerId);
    if (!peer) {
      return {
        success: false,
        messages: [],
        activePeers: Array.from(room.peers.keys())
      };
    }
    peer.lastSeen = now;
    for (const [pid, p] of room.peers.entries()) {
      if (pid !== peerId && now - p.lastSeen > SIGNAL_STALE_PEER_MS) {
        room.peers.delete(pid);
        room.peerInboxes.delete(pid);
        for (const [otherId, otherInbox] of room.peerInboxes.entries()) {
          otherInbox.push({
            id: `msg_${now}_${Math.random().toString(36).substring(2, 7)}`,
            roomCode: code,
            from: pid,
            to: otherId,
            type: "webrtc_peer_left",
            payload: { peerId: pid },
            timestamp: now
          });
        }
      }
    }
    this.ensureSignalHost(room);
    let inbox = room.peerInboxes.get(peerId);
    if (!inbox) {
      inbox = [];
      room.peerInboxes.set(peerId, inbox);
    }
    const messages = [...inbox];
    inbox.length = 0;
    const activePeers = Array.from(room.peers.keys()).filter((id) => id !== peerId);
    const peerDetails = Array.from(room.peers.values()).filter((p) => p.peerId !== peerId).map((p) => ({
      peerId: p.peerId,
      driverTag: p.driverTag || p.peerId,
      isHost: p.isHost
    }));
    return {
      success: true,
      messages,
      activePeers,
      peerDetails,
      circuit: room.circuit,
      sessionStage: room.sessionStage,
      lapCount: room.lapCount,
      collisionEnabled: room.collisionEnabled,
      maxDrivers: room.maxDrivers,
      isPublic: room.isPublic
    };
  }
  getSignalRoomInfo(roomCode) {
    const code = (roomCode || "").trim().toUpperCase();
    return this.signalRooms.get(code) || null;
  }
  listPublicSignalRooms() {
    const now = Date.now();
    return Array.from(this.signalRooms.values()).filter(
      (room) => room.isPublic && room.peers.size > 0 && now - room.lastActivity < 3e4 && (room.sessionStage === "lobby" || room.sessionStage === "paddock")
    ).map((room) => {
      const host = Array.from(room.peers.values()).find((peer) => peer.isHost);
      return {
        roomCode: room.roomCode,
        hostTag: host?.driverTag || "HOST",
        circuit: room.circuit,
        lapCount: room.lapCount,
        driverCount: room.peers.size,
        maxDrivers: room.maxDrivers
      };
    }).sort((a, b) => a.roomCode.localeCompare(b.roomCode));
  }
  // ==========================================
  // DIRECT PHONE-TO-DESKTOP WEBRTC PAIRING SIGNALING
  // ==========================================
  sendPairSignal(pairToken, from, type, payload) {
    const token = (pairToken || "").trim();
    if (!token) return { success: false, message: "Missing pairing token." };
    const now = Date.now();
    this.pruneStalePairSignals(now);
    let session = this.pairSignals.get(token);
    if (!session) {
      session = { hostInbox: [], controllerInbox: [], lastActivity: now };
      this.pairSignals.set(token, session);
    }
    session.lastActivity = now;
    const msg = { type, payload, timestamp: now };
    const inbox = from === "host" ? session.controllerInbox : session.hostInbox;
    inbox.push(msg);
    if (inbox.length > 64) {
      inbox.splice(0, inbox.length - 64);
    }
    return { success: true };
  }
  pollPairSignal(pairToken, role) {
    const token = (pairToken || "").trim();
    const now = Date.now();
    this.pruneStalePairSignals(now);
    const session = this.pairSignals.get(token);
    if (!session) return { success: true, messages: [] };
    session.lastActivity = now;
    const inbox = role === "host" ? session.hostInbox : session.controllerInbox;
    const messages = [...inbox];
    inbox.length = 0;
    return { success: true, messages };
  }
  // ==========================================
  // ACCOUNT-BOUND CROSS-TRACK CAR SETUP PRESETS
  // ==========================================
  getUserCarSetups(userId, vehicleId) {
    const list = this.carSetups.get(userId) || [];
    const filtered = vehicleId ? list.filter((item) => item.vehicleId === vehicleId) : list;
    return filtered.slice().sort((a, b) => b.updatedAt - a.updatedAt);
  }
  replaceUserCarSetups(userId, presets) {
    const clean = presets.filter((p) => p && p.userId === userId && VehicleRegistry.hasVehicle(p.vehicleId)).map((p) => ({
      ...p,
      setup: sanitizeCarSetup(p.setup, VehicleRegistry.getVehicle(p.vehicleId))
    }));
    this.carSetups.set(userId, clean);
  }
  saveUserCarSetup(userId, vehicleId, name, rawSetup, presetId) {
    if (!this.users.has(userId)) {
      return { success: false, message: "Account not found." };
    }
    if (!VehicleRegistry.hasVehicle(vehicleId)) {
      return { success: false, message: "Unknown vehicle profile." };
    }
    const nameCheck = validateSetupPresetName(name);
    if (!nameCheck.valid || !nameCheck.cleanName) {
      return { success: false, message: nameCheck.reason || "Invalid setup name." };
    }
    const profile = VehicleRegistry.getVehicle(vehicleId);
    const sanitizedSetup = sanitizeCarSetup(rawSetup, profile);
    const existing = [...this.carSetups.get(userId) || []];
    const now = Date.now();
    const targetNameLower = nameCheck.cleanName.toLowerCase();
    let existingIdx = presetId ? existing.findIndex((p) => p.id === presetId) : -1;
    if (existingIdx >= 0 && existing[existingIdx].userId !== userId) {
      return { success: false, message: "Cannot modify another driver preset." };
    }
    if (existingIdx < 0) {
      existingIdx = existing.findIndex(
        (p) => p.vehicleId === vehicleId && p.name.toLowerCase() === targetNameLower
      );
    }
    let saved;
    if (existingIdx >= 0) {
      saved = {
        ...existing[existingIdx],
        vehicleId,
        name: nameCheck.cleanName,
        setup: sanitizedSetup,
        updatedAt: now
      };
      existing[existingIdx] = saved;
    } else {
      const carCount = existing.filter((p) => p.vehicleId === vehicleId).length;
      if (carCount >= 25) {
        return { success: false, message: "Maximum 25 saved setups per car." };
      }
      if (existing.length >= 100) {
        return { success: false, message: "Maximum 100 saved setups per account." };
      }
      saved = {
        id: `stp_${crypto.randomBytes(8).toString("hex")}`,
        userId,
        vehicleId,
        name: nameCheck.cleanName,
        setup: sanitizedSetup,
        createdAt: now,
        updatedAt: now
      };
      existing.unshift(saved);
    }
    this.carSetups.set(userId, existing);
    this.saveToDisk();
    return {
      success: true,
      preset: saved,
      presets: this.getUserCarSetups(userId)
    };
  }
  deleteUserCarSetup(userId, presetId) {
    if (!presetId) {
      return { success: false, message: "Missing preset ID." };
    }
    const existing = this.carSetups.get(userId) || [];
    const idx = existing.findIndex((p) => p.id === presetId);
    if (idx < 0) {
      return { success: false, message: "Saved setup not found for your account." };
    }
    if (existing[idx].userId !== userId) {
      return { success: false, message: "Forbidden: preset belongs to another driver." };
    }
    const next = existing.filter((p) => p.id !== presetId);
    this.carSetups.set(userId, next);
    this.saveToDisk();
    return {
      success: true,
      presets: this.getUserCarSetups(userId)
    };
  }
  pruneStalePairSignals(now) {
    const maxAgeMs = 10 * 60 * 1e3;
    for (const [key, session] of this.pairSignals.entries()) {
      if (now - session.lastActivity > maxAgeMs) {
        this.pairSignals.delete(key);
      }
    }
  }
};
var globalDriverDatabase = new DriverDatabase({ enablePersistence: true });

// src/server/signal-room-store.ts
import { getCache } from "@vercel/functions";
var PEER_TTL_SEC = 90;
var ROOM_TTL_SEC = 150;
var MESSAGE_TTL_SEC = 60;
var STALE_PEER_MS = 65e3;
var PEER_HEARTBEAT_MS = 1e4;
var ROOM_HEARTBEAT_MS = 45e3;
var VALID_SESSION_STAGES = /* @__PURE__ */ new Set(["lobby", "paddock", "qualifying", "race"]);
var COALESCED_SIGNAL_TYPES = /* @__PURE__ */ new Set([
  "peer_pose_relay",
  "race_timing_update",
  "race_timing_snapshot",
  "ai_field_frame"
]);
function keyPart(value) {
  return encodeURIComponent(value);
}
function defaultMeta(roomCode) {
  return {
    roomCode,
    circuit: "spa_francorchamps",
    sessionStage: "lobby",
    lapCount: 3,
    maxDrivers: 10,
    collisionEnabled: false,
    isPublic: false,
    hostPeerId: null,
    hostTag: "HOST",
    driverCount: 0,
    lastActivity: Date.now()
  };
}
var SharedSignalRoomStore = class {
  constructor(cache) {
    this.cache = cache;
  }
  cache;
  metaKey(roomCode) {
    return `meta:${keyPart(roomCode)}`;
  }
  indexKey(roomCode) {
    return `idx:${keyPart(roomCode)}`;
  }
  peerKey(roomCode, peerId) {
    return `peer:${keyPart(roomCode)}:${keyPart(peerId)}`;
  }
  streamKey(roomCode, from, to) {
    return `stream:${keyPart(roomCode)}:${keyPart(from)}:${keyPart(to)}`;
  }
  inboxIndexKey(roomCode, to) {
    return `inbox:${keyPart(roomCode)}:${keyPart(to)}`;
  }
  async getMeta(roomCode) {
    return await this.cache.get(this.metaKey(roomCode));
  }
  async setMeta(meta) {
    await this.cache.set(this.metaKey(meta.roomCode), meta, { ttl: ROOM_TTL_SEC });
  }
  async getIndex(roomCode) {
    const index = await this.cache.get(this.indexKey(roomCode));
    return Array.isArray(index) ? index.filter((id) => typeof id === "string" && id.length > 0) : [];
  }
  async setIndex(roomCode, peerIds) {
    const index = Array.from(new Set(peerIds)).sort();
    await this.cache.set(this.indexKey(roomCode), index, { ttl: ROOM_TTL_SEC });
  }
  async getPeer(roomCode, peerId) {
    return await this.cache.get(this.peerKey(roomCode, peerId));
  }
  async setPeer(roomCode, peer) {
    await this.cache.set(this.peerKey(roomCode, peer.peerId), peer, { ttl: PEER_TTL_SEC });
  }
  async loadActivePeers(roomCode, index, now, staleMs = STALE_PEER_MS) {
    const entries = await Promise.all(index.map(async (peerId) => {
      const peer = await this.getPeer(roomCode, peerId);
      return [peerId, peer];
    }));
    const peers = /* @__PURE__ */ new Map();
    for (const [peerId, peer] of entries) {
      if (peer && now - peer.lastSeen <= staleMs) peers.set(peerId, peer);
    }
    return peers;
  }
  async appendMessage(roomCode, from, to, type, payload, timestamp = Date.now()) {
    const key = this.streamKey(roomCode, from, to);
    const existing = await this.cache.get(key) || [];
    const message = {
      id: `msg_${timestamp}_${Math.random().toString(36).slice(2, 10)}`,
      roomCode,
      from,
      to,
      type,
      payload,
      timestamp
    };
    if (COALESCED_SIGNAL_TYPES.has(type)) {
      const prevIdx = existing.findIndex((entry) => entry.type === type && entry.from === from);
      if (prevIdx >= 0) {
        existing[prevIdx] = message;
      } else {
        existing.push(message);
      }
    } else {
      existing.push(message);
    }
    if (existing.length > 64) existing.splice(0, existing.length - 64);
    await this.cache.set(key, existing, { ttl: MESSAGE_TTL_SEC });
    const inboxKey = this.inboxIndexKey(roomCode, to);
    const inboxSenders = await this.cache.get(inboxKey) || [];
    if (!inboxSenders.includes(from)) {
      inboxSenders.push(from);
      await this.cache.set(inboxKey, inboxSenders, { ttl: MESSAGE_TTL_SEC });
    }
  }
  async refreshPublicIndex(meta, forceRefresh = false) {
    const key = "public-rooms:v1";
    const current = await this.cache.get(key) || [];
    const indexed = new Set(current);
    const wasListed = indexed.has(meta.roomCode);
    const isListable = meta.isPublic && meta.driverCount > 0 && Date.now() - meta.lastActivity < 3e4 && (meta.sessionStage === "lobby" || meta.sessionStage === "paddock");
    if (isListable) {
      if (wasListed && !forceRefresh) return;
      indexed.add(meta.roomCode);
    } else {
      if (!wasListed) return;
      indexed.delete(meta.roomCode);
    }
    await this.cache.set(key, Array.from(indexed).sort(), { ttl: ROOM_TTL_SEC });
  }
  async removeFromPublicIndex(roomCode) {
    const key = "public-rooms:v1";
    const current = await this.cache.get(key) || [];
    const next = current.filter((code) => code !== roomCode);
    if (next.length !== current.length) {
      await this.cache.set(key, next, { ttl: ROOM_TTL_SEC });
    }
  }
  async join(roomCode, peerId, driverTag, isHost = false, roomConfig) {
    const code = (roomCode || "").trim().toUpperCase();
    const now = Date.now();
    let meta = await this.getMeta(code);
    if (!meta) meta = defaultMeta(code);
    const wasPublic = meta.isPublic;
    let index = await this.getIndex(code);
    let peers = await this.loadActivePeers(code, index, now, STALE_PEER_MS);
    const existingPeer = peers.get(peerId);
    if (peers.size === 0) {
      meta = defaultMeta(code);
    }
    const buildPeerDetails = () => Array.from(peers.values()).filter((entry) => entry.peerId !== peerId).map((entry) => ({
      peerId: entry.peerId,
      driverTag: entry.driverTag || entry.peerId,
      isHost: entry.isHost
    }));
    const failure = (message, inProgress = false) => ({
      success: false,
      message,
      ...inProgress ? { inProgress: true } : {},
      roomCode: code,
      peerId,
      isHost: false,
      activePeers: Array.from(peers.keys()).filter((id) => id !== peerId),
      peerDetails: buildPeerDetails(),
      circuit: meta.circuit,
      sessionStage: meta.sessionStage,
      lapCount: meta.lapCount,
      collisionEnabled: meta.collisionEnabled,
      maxDrivers: meta.maxDrivers,
      isPublic: meta.isPublic
    });
    if (meta.sessionStage && meta.sessionStage !== "lobby" && meta.sessionStage !== "paddock" && !existingPeer) {
      return failure(`Session is currently in progress (${meta.sessionStage.toUpperCase()}). Please wait for the host to restart or finish the race.`, true);
    }
    const activeHost = Array.from(peers.values()).find((peer2) => peer2.isHost);
    if (isHost && activeHost && activeHost.peerId !== peerId) {
      return failure("That room code is already in use. Generate another room or join as a driver.");
    }
    if (!existingPeer && peers.size >= meta.maxDrivers) {
      return failure(`This room is full (${meta.maxDrivers} drivers).`);
    }
    const actualHost = Boolean(existingPeer?.isHost || isHost || !activeHost);
    if (isHost && roomConfig && (peers.size === 0 || existingPeer?.isHost)) {
      if (roomConfig.circuit) meta.circuit = String(roomConfig.circuit);
      if (typeof roomConfig.lapCount === "number" && Number.isFinite(roomConfig.lapCount)) {
        meta.lapCount = Math.max(1, Math.floor(roomConfig.lapCount));
      }
      if (typeof roomConfig.collisionEnabled === "boolean") {
        meta.collisionEnabled = roomConfig.collisionEnabled;
      }
      if (typeof roomConfig.isPublic === "boolean") {
        meta.isPublic = roomConfig.isPublic;
      }
      if (typeof roomConfig.maxDrivers === "number" && Number.isFinite(roomConfig.maxDrivers)) {
        meta.maxDrivers = Math.max(peers.size + (existingPeer ? 0 : 1), Math.max(2, Math.min(16, Math.floor(roomConfig.maxDrivers))));
      }
      if (roomConfig.sessionStage && VALID_SESSION_STAGES.has(roomConfig.sessionStage)) {
        meta.sessionStage = roomConfig.sessionStage;
      }
    }
    const peer = {
      peerId,
      driverTag: driverTag?.trim().slice(0, 32) || peerId,
      isHost: actualHost,
      lastSeen: now
    };
    await this.setPeer(code, peer);
    peers.set(peerId, peer);
    index = Array.from(/* @__PURE__ */ new Set([...index, ...peers.keys()]));
    await this.setIndex(code, index);
    if (!meta.hostPeerId || actualHost && meta.hostPeerId !== peerId) {
      meta.hostPeerId = actualHost ? peerId : meta.hostPeerId;
    }
    meta.hostTag = Array.from(peers.values()).find((entry) => entry.peerId === meta.hostPeerId)?.driverTag || "HOST";
    meta.driverCount = peers.size;
    meta.lastActivity = now;
    await this.setMeta(meta);
    if (meta.isPublic || wasPublic) {
      await this.refreshPublicIndex(meta, true);
    }
    const existingPeers = Array.from(peers.keys()).filter((id) => id !== peerId);
    await Promise.all(existingPeers.map((otherId) => this.appendMessage(
      code,
      peerId,
      otherId,
      "peer_joined",
      { peerId, driverTag: peer.driverTag, isHost: actualHost },
      now
    )));
    return {
      success: true,
      roomCode: code,
      peerId,
      isHost: actualHost,
      activePeers: existingPeers,
      peerDetails: buildPeerDetails(),
      circuit: meta.circuit,
      sessionStage: meta.sessionStage,
      lapCount: meta.lapCount,
      collisionEnabled: meta.collisionEnabled,
      maxDrivers: meta.maxDrivers,
      isPublic: meta.isPublic
    };
  }
  async send(roomCode, from, to, type, payload) {
    const code = (roomCode || "").trim().toUpperCase();
    const meta = await this.getMeta(code);
    if (!meta) return { success: false, deliveredTo: 0 };
    const now = Date.now();
    const index = await this.getIndex(code);
    const peers = await this.loadActivePeers(code, index, now);
    const sender = peers.get(from);
    if (!sender) return { success: false, deliveredTo: 0 };
    if (now - sender.lastSeen >= PEER_HEARTBEAT_MS) {
      sender.lastSeen = now;
      await this.setPeer(code, sender);
    }
    const canControlSession = sender.isHost || meta.hostPeerId === from;
    const wasPublic = meta.isPublic;
    const config = payload?.config ?? payload;
    let metaDirty = false;
    const applyConfigToMeta = () => {
      if (!config) return;
      if (config.circuit && meta.circuit !== String(config.circuit)) {
        meta.circuit = String(config.circuit);
        metaDirty = true;
      }
      if (typeof config.lapCount === "number") {
        const nextLaps = Math.max(1, Math.floor(config.lapCount));
        if (meta.lapCount !== nextLaps) {
          meta.lapCount = nextLaps;
          metaDirty = true;
        }
      }
      if (typeof config.collisionEnabled === "boolean" && meta.collisionEnabled !== config.collisionEnabled) {
        meta.collisionEnabled = config.collisionEnabled;
        metaDirty = true;
      }
      if (typeof config.isPublic === "boolean" && meta.isPublic !== config.isPublic) {
        meta.isPublic = config.isPublic;
        metaDirty = true;
      }
      if (typeof config.maxDrivers === "number") {
        const nextMax = Math.max(peers.size, Math.max(2, Math.min(16, Math.floor(config.maxDrivers))));
        if (meta.maxDrivers !== nextMax) {
          meta.maxDrivers = nextMax;
          metaDirty = true;
        }
      }
    };
    if (type === "lobby_config_update" && config && canControlSession) {
      applyConfigToMeta();
      if (config.sessionStage && meta.sessionStage !== String(config.sessionStage)) {
        meta.sessionStage = String(config.sessionStage);
        metaDirty = true;
      }
    } else if (type === "race_start_qualifying" && canControlSession) {
      applyConfigToMeta();
      if (meta.sessionStage !== "qualifying") {
        meta.sessionStage = "qualifying";
        metaDirty = true;
      }
    } else if (type === "race_start_launch" && canControlSession) {
      applyConfigToMeta();
      if (meta.sessionStage !== "race") {
        meta.sessionStage = "race";
        metaDirty = true;
      }
    } else if (type === "lobby_stage_reset" && canControlSession) {
      if (meta.sessionStage !== "lobby") {
        meta.sessionStage = "lobby";
        metaDirty = true;
      }
    }
    const nextHostTag = Array.from(peers.values()).find((peer) => peer.isHost)?.driverTag || "HOST";
    if (meta.driverCount !== peers.size || meta.hostTag !== nextHostTag) {
      metaDirty = true;
    }
    if (metaDirty || meta.isPublic && now - meta.lastActivity >= ROOM_HEARTBEAT_MS) {
      meta.lastActivity = now;
      meta.driverCount = peers.size;
      meta.hostTag = nextHostTag;
      await this.setMeta(meta);
      if (metaDirty && (meta.isPublic || wasPublic)) {
        await this.refreshPublicIndex(meta, true);
      }
    }
    const recipients = to && to !== "all" ? [to] : Array.from(peers.keys()).filter((peerId) => peerId !== from);
    await Promise.all(recipients.map((recipient) => this.appendMessage(
      code,
      from,
      recipient,
      type,
      payload,
      now
    )));
    return { success: true, deliveredTo: recipients.length };
  }
  async poll(roomCode, peerId) {
    const code = (roomCode || "").trim().toUpperCase();
    const meta = await this.getMeta(code);
    if (!meta) {
      return { success: false, messages: [], activePeers: [] };
    }
    const now = Date.now();
    const previousIndex = await this.getIndex(code);
    let peers = await this.loadActivePeers(code, previousIndex, now);
    const caller = peers.get(peerId);
    if (!caller) {
      return { success: false, messages: [], activePeers: Array.from(peers.keys()).filter((id) => id !== peerId) };
    }
    if (now - caller.lastSeen >= PEER_HEARTBEAT_MS) {
      caller.lastSeen = now;
      await this.setPeer(code, caller);
    }
    const stalePeerIds = previousIndex.filter((id) => id !== peerId && !peers.has(id));
    for (const staleId of stalePeerIds) {
      await this.cache.delete(this.peerKey(code, staleId));
    }
    const activeIndex = Array.from(peers.keys()).sort();
    const indexChanged = stalePeerIds.length > 0 || activeIndex.length !== previousIndex.length || activeIndex.some((id, i) => id !== previousIndex[i]);
    if (indexChanged || now - meta.lastActivity >= ROOM_HEARTBEAT_MS) {
      await this.setIndex(code, activeIndex);
    }
    let metaDirty = stalePeerIds.length > 0;
    let activeHost = Array.from(peers.values()).find((peer) => peer.isHost);
    let hostMigrationSender = null;
    if (!activeHost) {
      const promotedId = activeIndex[0];
      const promoted = promotedId ? peers.get(promotedId) : void 0;
      if (promoted) {
        promoted.isHost = true;
        await this.setPeer(code, promoted);
        activeHost = promoted;
        meta.hostPeerId = promoted.peerId;
        metaDirty = true;
        const migrationSender = stalePeerIds[0] || "system";
        hostMigrationSender = migrationSender;
        await Promise.all(activeIndex.map((id) => this.appendMessage(
          code,
          migrationSender,
          id,
          "host_changed",
          { hostPeerId: promoted.peerId },
          now
        )));
      }
    } else if (meta.hostPeerId !== activeHost.peerId) {
      meta.hostPeerId = activeHost.peerId;
      metaDirty = true;
    }
    const inboxSenders = await this.cache.get(this.inboxIndexKey(code, peerId)) || [];
    const senderIds = Array.from(/* @__PURE__ */ new Set([
      ...previousIndex,
      ...activeIndex,
      ...inboxSenders,
      ...hostMigrationSender ? [hostMigrationSender] : []
    ])).filter((id) => id !== peerId);
    const streamKeys = senderIds.map((id) => this.streamKey(code, id, peerId));
    const streams = await Promise.all(streamKeys.map((key) => this.cache.get(key)));
    const byId = /* @__PURE__ */ new Map();
    streams.forEach((stream) => {
      for (const message of stream || []) {
        if (message?.id) byId.set(message.id, message);
      }
    });
    await Promise.all(streamKeys.map(async (key, index) => {
      const batch = streams[index];
      if (!batch || batch.length === 0) return;
      const hasNonCoalesced = batch.some((message) => !COALESCED_SIGNAL_TYPES.has(message.type));
      if (!hasNonCoalesced) return;
      const drained = new Set(batch.map((message) => message.id));
      const latest = await this.cache.get(key) || [];
      const remaining = latest.filter((message) => !drained.has(message.id));
      if (remaining.length > 0) {
        await this.cache.set(key, remaining, { ttl: MESSAGE_TTL_SEC });
      } else {
        await this.cache.delete(key);
      }
    }));
    if (stalePeerIds.length > 0) {
      await Promise.all(stalePeerIds.flatMap((staleId) => activeIndex.map((recipient) => this.appendMessage(
        code,
        staleId,
        recipient,
        "webrtc_peer_left",
        { peerId: staleId },
        now
      ))));
    }
    const nextHostTag = activeHost?.driverTag || "HOST";
    if (meta.driverCount !== peers.size || meta.hostTag !== nextHostTag) {
      metaDirty = true;
    }
    if (metaDirty || now - meta.lastActivity >= ROOM_HEARTBEAT_MS) {
      meta.driverCount = peers.size;
      meta.hostPeerId = activeHost?.peerId ?? null;
      meta.hostTag = nextHostTag;
      meta.lastActivity = now;
      await this.setMeta(meta);
      if (meta.isPublic) {
        await this.refreshPublicIndex(meta, true);
      }
    }
    return {
      success: true,
      messages: Array.from(byId.values()).sort((a, b) => a.timestamp - b.timestamp),
      activePeers: activeIndex.filter((id) => id !== peerId),
      peerDetails: Array.from(peers.values()).filter((entry) => entry.peerId !== peerId).map((entry) => ({
        peerId: entry.peerId,
        driverTag: entry.driverTag || entry.peerId,
        isHost: entry.isHost
      })),
      circuit: meta.circuit,
      sessionStage: meta.sessionStage,
      lapCount: meta.lapCount,
      collisionEnabled: meta.collisionEnabled,
      maxDrivers: meta.maxDrivers,
      isPublic: meta.isPublic
    };
  }
  async leave(roomCode, peerId) {
    const code = (roomCode || "").trim().toUpperCase();
    const meta = await this.getMeta(code);
    if (!meta) return { success: true, remainingPeers: 0 };
    const now = Date.now();
    const index = await this.getIndex(code);
    const peers = await this.loadActivePeers(code, index, now);
    const leaving = peers.get(peerId);
    peers.delete(peerId);
    await this.cache.delete(this.peerKey(code, peerId));
    const activeIndex = Array.from(peers.keys());
    if (activeIndex.length === 0) {
      await this.cache.delete(this.metaKey(code));
      await this.cache.delete(this.indexKey(code));
      if (meta.isPublic) {
        await this.removeFromPublicIndex(code);
      }
      return { success: true, remainingPeers: 0 };
    }
    await Promise.all(activeIndex.map((recipient) => this.appendMessage(
      code,
      peerId,
      recipient,
      "webrtc_peer_left",
      { peerId },
      now
    )));
    let activeHost = Array.from(peers.values()).find((peer) => peer.isHost);
    if (!activeHost || leaving?.isHost) {
      const promotedId = activeIndex.slice().sort()[0];
      const promoted = peers.get(promotedId);
      if (promoted) {
        for (const peer of peers.values()) peer.isHost = peer.peerId === promoted.peerId;
        await Promise.all(Array.from(peers.values()).map((peer) => this.setPeer(code, peer)));
        activeHost = promoted;
        await Promise.all(activeIndex.map((recipient) => this.appendMessage(
          code,
          leaving?.peerId || "system",
          recipient,
          "host_changed",
          { hostPeerId: promoted.peerId },
          now
        )));
      }
    }
    meta.hostPeerId = activeHost?.peerId ?? null;
    meta.hostTag = activeHost?.driverTag || "HOST";
    meta.driverCount = peers.size;
    meta.lastActivity = now;
    await this.setIndex(code, activeIndex);
    await this.setMeta(meta);
    if (meta.isPublic) {
      await this.refreshPublicIndex(meta);
    }
    return { success: true, remainingPeers: peers.size };
  }
  async listPublic() {
    const index = await this.cache.get("public-rooms:v1") || [];
    const metas = await Promise.all(index.map((code) => this.getMeta(code)));
    const now = Date.now();
    return metas.filter((meta) => Boolean(
      meta && meta.isPublic && meta.driverCount > 0 && now - meta.lastActivity < 3e4 && (meta.sessionStage === "lobby" || meta.sessionStage === "paddock")
    )).map((meta) => ({
      roomCode: meta.roomCode,
      hostTag: meta.hostTag,
      circuit: meta.circuit,
      lapCount: meta.lapCount,
      driverCount: meta.driverCount,
      maxDrivers: meta.maxDrivers
    })).sort((a, b) => a.roomCode.localeCompare(b.roomCode));
  }
};
var cachedStore = null;
function isSharedSignalStoreEnabled() {
  return typeof process !== "undefined" && process.env?.VERCEL === "1";
}
function getSharedSignalStore() {
  if (!isSharedSignalStoreEnabled()) return null;
  if (cachedStore) return cachedStore;
  try {
    cachedStore = new SharedSignalRoomStore(getCache({ namespace: "fow-signal" }));
    return cachedStore;
  } catch {
    return null;
  }
}
async function joinSharedSignalRoom(roomCode, peerId, driverTag, isHost, roomConfig) {
  const store = getSharedSignalStore();
  if (!store) return null;
  try {
    return await store.join(roomCode, peerId, driverTag, isHost, roomConfig);
  } catch {
    return null;
  }
}
async function leaveSharedSignalRoom(roomCode, peerId) {
  const store = getSharedSignalStore();
  if (!store) return null;
  try {
    return await store.leave(roomCode, peerId);
  } catch {
    return null;
  }
}
async function sendSharedSignalMessage(roomCode, from, to, type, payload) {
  const store = getSharedSignalStore();
  if (!store) return null;
  try {
    return await store.send(roomCode, from, to, type, payload);
  } catch {
    return null;
  }
}
async function pollSharedSignalMessages(roomCode, peerId) {
  const store = getSharedSignalStore();
  if (!store) return null;
  try {
    return await store.poll(roomCode, peerId);
  } catch {
    return null;
  }
}
async function listSharedPublicSignalRooms() {
  const store = getSharedSignalStore();
  if (!store) return null;
  try {
    return await store.listPublic();
  } catch {
    return null;
  }
}

// src/server/leaderboard-store.ts
import { getCache as getCache2 } from "@vercel/functions";
var BOARD_TTL_SEC = 60 * 60 * 24 * 7;
var MAX_SHARED_BOARD_ENTRIES = 200;
function getUpstashCredentials(env = process.env) {
  const url = (env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || "").trim().replace(/\/+$/, "");
  const token = (env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || "").trim();
  if (!url || !token) return null;
  return { url, token };
}
function normalizeClassKey2(vehicleClass) {
  const clean = (vehicleClass || "GTE").trim().toLowerCase();
  return clean || "gte";
}
function leaderboardEntrySlotKey(entry) {
  return `${entry.driverTag.trim().toLowerCase()}::${normalizeClassKey2(entry.vehicleClass)}`;
}
function mergeLeaderboardLists(base, incoming) {
  const bySlot = /* @__PURE__ */ new Map();
  for (const item of [...base, ...incoming]) {
    if (!item || !item.driverTag || !Number.isFinite(item.lapTimeMs) || item.lapTimeMs <= 0) continue;
    const slot = leaderboardEntrySlotKey(item);
    const prev = bySlot.get(slot);
    if (!prev || item.lapTimeMs < prev.lapTimeMs) {
      bySlot.set(slot, { ...item });
    }
  }
  const merged = Array.from(bySlot.values());
  merged.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
  const trimmed = merged.slice(0, MAX_SHARED_BOARD_ENTRIES);
  if (trimmed.length > 0) {
    const leaderTime = trimmed[0].lapTimeMs;
    trimmed.forEach((item, index) => {
      item.rank = index + 1;
      item.deltaToLeaderMs = Math.round(item.lapTimeMs - leaderTime);
    });
  }
  return trimmed;
}
function createUpstashRestCache(creds, fetchImpl = globalThis.fetch, keyPrefix = "fow:lb:") {
  const exec = async (command) => {
    const res = await fetchImpl(creds.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${creds.token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(command)
    });
    if (!res.ok) {
      throw new Error(`Upstash REST error HTTP ${res.status}`);
    }
    const data = await res.json();
    if (data.error) {
      throw new Error(`Upstash REST command error: ${data.error}`);
    }
    return data.result;
  };
  return {
    get: async (key) => {
      const raw = await exec(["GET", `${keyPrefix}${key}`]);
      if (typeof raw !== "string") return null;
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    },
    set: async (key, value) => {
      await exec(["SET", `${keyPrefix}${key}`, JSON.stringify(value)]);
    },
    delete: async (key) => {
      await exec(["DEL", `${keyPrefix}${key}`]);
    },
    expireTag: async () => {
    }
  };
}
var cachedLeaderboardBackend = null;
function isSharedLeaderboardEnabled() {
  if (typeof process === "undefined") return false;
  return Boolean(getUpstashCredentials(process.env) || process.env?.VERCEL === "1");
}
function getActiveLeaderboardBackend() {
  if (typeof process === "undefined") return "memory";
  if (getUpstashCredentials(process.env)) return "upstash";
  if (process.env?.VERCEL === "1") return "vercel-cache";
  return "memory";
}
function getSharedLeaderboardContext() {
  if (typeof process === "undefined") return null;
  if (cachedLeaderboardBackend) return cachedLeaderboardBackend;
  const upstashCreds = getUpstashCredentials(process.env);
  if (upstashCreds) {
    const cache = createUpstashRestCache(upstashCreds);
    const store = new SharedLeaderboardStore(cache, "upstash");
    cachedLeaderboardBackend = { cache, backend: "upstash", store };
    return cachedLeaderboardBackend;
  }
  if (process.env?.VERCEL !== "1") return null;
  try {
    const cache = getCache2({ namespace: "fow-leaderboard" });
    const store = new SharedLeaderboardStore(cache, "vercel-cache");
    cachedLeaderboardBackend = { cache, backend: "vercel-cache", store };
    return cachedLeaderboardBackend;
  } catch {
    return null;
  }
}
var SharedLeaderboardStore = class {
  constructor(cache, backend = "vercel-cache") {
    this.cache = cache;
    this.backend = backend;
  }
  cache;
  backend;
  boardKey(circuitId) {
    return `board:${encodeURIComponent(circuitId.toLowerCase())}`;
  }
  slotKey(circuitId, entry) {
    return `entry:${encodeURIComponent(circuitId.toLowerCase())}:${encodeURIComponent(leaderboardEntrySlotKey(entry))}`;
  }
  ghostKey(circuitId, vehicleClass, weather) {
    return `ghost:${encodeURIComponent(circuitId.toLowerCase())}:${encodeURIComponent(vehicleClass)}:${encodeURIComponent(weather)}`;
  }
  entryGhostKey(circuitId, entryId) {
    return `entry-ghost:${encodeURIComponent(circuitId.toLowerCase())}:${encodeURIComponent(entryId)}`;
  }
  setOptions() {
    return this.backend === "upstash" ? void 0 : { ttl: BOARD_TTL_SEC };
  }
  async loadEntries(circuitId) {
    const raw = await this.cache.get(this.boardKey(circuitId));
    return Array.isArray(raw) ? raw : [];
  }
  async saveEntry(circuitId, entry, ghostTrajectory, isWorldRecord) {
    const cid = circuitId.toLowerCase();
    const targetSlot = leaderboardEntrySlotKey(entry);
    const opts = this.setOptions();
    await this.cache.set(this.slotKey(cid, entry), entry, opts);
    const existing = await this.loadEntries(cid);
    let merged = mergeLeaderboardLists(existing, [entry]);
    await this.cache.set(this.boardKey(cid), merged, opts);
    const verify = await this.loadEntries(cid);
    const verifiedMine = verify.find((item) => leaderboardEntrySlotKey(item) === targetSlot);
    if (!verifiedMine || entry.lapTimeMs < verifiedMine.lapTimeMs) {
      merged = mergeLeaderboardLists(verify, merged);
      await this.cache.set(this.boardKey(cid), merged, opts);
    } else {
      merged = verify;
    }
    const entryClassKey = normalizeClassKey2(entry.vehicleClass);
    const entryBucket = normalizeLeaderboardClassBucket(entry.vehicleClass);
    const entryWeatherKey = (entry.weather || "clear").trim().toLowerCase();
    const bucketEntries = merged.filter(
      (item) => normalizeLeaderboardClassBucket(item.vehicleClass) === entryBucket
    );
    const bucketRank = bucketEntries.findIndex(
      (item) => leaderboardEntrySlotKey(item) === targetSlot
    ) + 1;
    const compactedGhost = ghostTrajectory && ghostTrajectory.length >= 5 ? compactGhostTrajectory(ghostTrajectory, 600) : null;
    let boardDirty = false;
    const savedMine = merged.find((item) => leaderboardEntrySlotKey(item) === targetSlot);
    if (savedMine && savedMine.lapTimeMs === entry.lapTimeMs) {
      if (bucketRank > 0 && bucketRank <= MAX_STORED_GHOSTS_PER_CLASS && compactedGhost) {
        await this.cache.set(this.entryGhostKey(cid, savedMine.id), compactedGhost, opts);
        if (!savedMine.hasGhostTrajectory) {
          savedMine.hasGhostTrajectory = true;
          boardDirty = true;
        }
      } else if (bucketRank > MAX_STORED_GHOSTS_PER_CLASS && savedMine.hasGhostTrajectory) {
        await this.cache.delete(this.entryGhostKey(cid, savedMine.id));
        savedMine.hasGhostTrajectory = false;
        boardDirty = true;
      }
    }
    for (let idx = MAX_STORED_GHOSTS_PER_CLASS; idx < bucketEntries.length; idx++) {
      const displaced = bucketEntries[idx];
      if (displaced.hasGhostTrajectory) {
        await this.cache.delete(this.entryGhostKey(cid, displaced.id));
        displaced.hasGhostTrajectory = false;
        boardDirty = true;
      }
    }
    if (boardDirty) {
      await this.cache.set(this.boardKey(cid), merged, opts);
    }
    const fastestInClassWeather = merged.filter(
      (item) => normalizeClassKey2(item.vehicleClass) === entryClassKey && (item.weather || "clear").trim().toLowerCase() === entryWeatherKey
    ).reduce((min, item) => Math.min(min, item.lapTimeMs), Infinity);
    const isSharedClassWeatherLeader = Boolean(isWorldRecord) && Number.isFinite(fastestInClassWeather) && entry.lapTimeMs <= fastestInClassWeather && merged.some(
      (item) => leaderboardEntrySlotKey(item) === targetSlot && item.lapTimeMs === entry.lapTimeMs
    );
    if (isSharedClassWeatherLeader && compactedGhost) {
      await this.cache.set(
        this.ghostKey(cid, entry.vehicleClass || "GTE", entry.weather || "clear"),
        compactedGhost,
        opts
      );
    }
    return merged;
  }
  async loadEntryGhost(circuitId, entryId) {
    const frames = await this.cache.get(
      this.entryGhostKey(circuitId, entryId)
    );
    return Array.isArray(frames) && frames.length > 0 ? frames : null;
  }
  async removeEntryGhost(circuitId, entryId) {
    await this.cache.delete(this.entryGhostKey(circuitId, entryId));
  }
  async loadWorldRecordGhost(circuitId, vehicleClass, weather) {
    const frames = await this.cache.get(
      this.ghostKey(circuitId, vehicleClass || "GTE", weather || "clear")
    );
    return Array.isArray(frames) && frames.length > 0 ? frames : null;
  }
  async removeEntry(circuitId, entryId) {
    const cid = circuitId.toLowerCase();
    const existing = await this.loadEntries(cid);
    const target = existing.find((entry) => entry.id === entryId) || null;
    const filtered = existing.filter((entry) => entry.id !== entryId);
    if (target) {
      await this.cache.delete(this.slotKey(cid, target));
      await this.cache.delete(this.entryGhostKey(cid, target.id));
    }
    if (filtered.length === existing.length) return null;
    filtered.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
    if (filtered.length > 0) {
      const leaderTime = filtered[0].lapTimeMs;
      filtered.forEach((item, index) => {
        item.rank = index + 1;
        item.deltaToLeaderMs = Math.round(item.lapTimeMs - leaderTime);
      });
    }
    await this.cache.set(this.boardKey(cid), filtered, this.setOptions());
    if (target && target.rank === 1) {
      await this.removeWorldRecordGhost(cid, target.vehicleClass || "GTE", target.weather || "clear");
    }
    return target;
  }
  async updateEntry(circuitId, entryId, updatedEntry) {
    const cid = circuitId.toLowerCase();
    const existing = await this.loadEntries(cid);
    const idx = existing.findIndex((entry) => entry.id === entryId);
    const nextList = existing.slice();
    let previous = null;
    if (idx >= 0) {
      previous = existing[idx];
      nextList[idx] = { ...updatedEntry };
    } else {
      nextList.push({ ...updatedEntry });
    }
    if (previous && leaderboardEntrySlotKey(previous) !== leaderboardEntrySlotKey(updatedEntry)) {
      await this.cache.delete(this.slotKey(cid, previous));
    }
    nextList.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
    if (nextList.length > 0) {
      const leaderTime = nextList[0].lapTimeMs;
      nextList.forEach((item, index) => {
        item.rank = index + 1;
        item.deltaToLeaderMs = Math.round(item.lapTimeMs - leaderTime);
      });
    }
    const opts = this.setOptions();
    await this.cache.set(this.slotKey(cid, updatedEntry), updatedEntry, opts);
    await this.cache.set(this.boardKey(cid), nextList, opts);
    return nextList;
  }
  async removeWorldRecordGhost(circuitId, vehicleClass, weather) {
    await this.cache.delete(this.ghostKey(circuitId, vehicleClass || "GTE", weather || "clear"));
  }
  async removeEntriesByDriver(circuitIds, driverTag, userId) {
    const tagKey = driverTag.trim().toLowerCase();
    let removedCount = 0;
    const clearedGhosts = [];
    for (const rawCid of circuitIds) {
      const cid = rawCid.toLowerCase();
      const existing = await this.loadEntries(cid);
      if (existing.length === 0) continue;
      const toRemove = existing.filter(
        (entry) => tagKey && entry.driverTag.trim().toLowerCase() === tagKey || userId && entry.userId === userId
      );
      if (toRemove.length === 0) continue;
      removedCount += toRemove.length;
      const remaining = existing.filter((entry) => !toRemove.includes(entry));
      for (const removed of toRemove) {
        await this.cache.delete(this.slotKey(cid, removed));
        await this.cache.delete(this.entryGhostKey(cid, removed.id));
        if (removed.rank === 1) {
          const ghostInfo = {
            circuitId: cid,
            vehicleClass: removed.vehicleClass || "GTE",
            weather: removed.weather || "clear"
          };
          clearedGhosts.push(ghostInfo);
          await this.removeWorldRecordGhost(ghostInfo.circuitId, ghostInfo.vehicleClass, ghostInfo.weather);
        }
      }
      remaining.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
      if (remaining.length > 0) {
        const leaderTime = remaining[0].lapTimeMs;
        remaining.forEach((item, index) => {
          item.rank = index + 1;
          item.deltaToLeaderMs = Math.round(item.lapTimeMs - leaderTime);
        });
      }
      await this.cache.set(this.boardKey(cid), remaining, this.setOptions());
    }
    return { removedCount, clearedGhosts };
  }
};
async function loadSharedLeaderboardEntries(circuitId) {
  const ctx = getSharedLeaderboardContext();
  if (!ctx) return null;
  try {
    return await ctx.store.loadEntries(circuitId);
  } catch {
    return null;
  }
}
async function loadAllSharedLeaderboardEntries(circuitIds) {
  const ctx = getSharedLeaderboardContext();
  if (!ctx) return null;
  try {
    const out = {};
    await Promise.all(
      circuitIds.map(async (cid) => {
        const entries = await ctx.store.loadEntries(cid);
        if (entries.length > 0) {
          out[cid.toLowerCase()] = entries;
        }
      })
    );
    return out;
  } catch {
    return null;
  }
}
async function updateSharedLeaderboardEntry(circuitId, entryId, updatedEntry, storeOverride) {
  const store = storeOverride || getSharedLeaderboardContext()?.store;
  if (!store) return null;
  try {
    return await store.updateEntry(circuitId, entryId, updatedEntry);
  } catch {
    return null;
  }
}
async function removeSharedWorldRecordGhost(circuitId, vehicleClass = "GTE", weather = "clear", storeOverride) {
  const store = storeOverride || getSharedLeaderboardContext()?.store;
  if (!store) return;
  try {
    await store.removeWorldRecordGhost(circuitId, vehicleClass, weather);
  } catch {
  }
}
async function removeSharedLeaderboardEntriesByDriver(circuitIds, driverTag, userId, storeOverride) {
  const store = storeOverride || getSharedLeaderboardContext()?.store;
  if (!store) return null;
  try {
    return await store.removeEntriesByDriver(circuitIds, driverTag, userId);
  } catch {
    return null;
  }
}
async function saveSharedLeaderboardEntryWithStatus(circuitId, entry, ghostTrajectory, isWorldRecord, storeOverride) {
  if (storeOverride) {
    try {
      const entries = await storeOverride.saveEntry(circuitId, entry, ghostTrajectory, isWorldRecord);
      return { entries, persisted: true, backend: storeOverride.backend };
    } catch (err) {
      console.warn("[LeaderboardStore] Shared save failed:", err);
      return { entries: [], persisted: false, backend: storeOverride.backend };
    }
  }
  const ctx = getSharedLeaderboardContext();
  if (!ctx) {
    return { entries: [], persisted: false, backend: "memory" };
  }
  try {
    const entries = await ctx.store.saveEntry(circuitId, entry, ghostTrajectory, isWorldRecord);
    return { entries, persisted: true, backend: ctx.backend };
  } catch (err) {
    console.warn(`[LeaderboardStore] Failed to persist leaderboard entry to ${ctx.backend}:`, err);
    return { entries: [], persisted: false, backend: ctx.backend };
  }
}
async function loadSharedWorldRecordGhost(circuitId, vehicleClass = "GTE", weather = "clear") {
  const ctx = getSharedLeaderboardContext();
  if (!ctx) return null;
  try {
    return await ctx.store.loadWorldRecordGhost(circuitId, vehicleClass, weather);
  } catch {
    return null;
  }
}
async function loadSharedEntryGhost(circuitId, entryId, storeOverride) {
  const store = storeOverride || getSharedLeaderboardContext()?.store;
  if (!store) return null;
  try {
    return await store.loadEntryGhost(circuitId, entryId);
  } catch {
    return null;
  }
}
async function removeSharedEntryGhost(circuitId, entryId, storeOverride) {
  const store = storeOverride || getSharedLeaderboardContext()?.store;
  if (!store) return;
  try {
    await store.removeEntryGhost(circuitId, entryId);
  } catch {
  }
}
async function removeSharedLeaderboardEntry(circuitId, entryId) {
  const ctx = getSharedLeaderboardContext();
  if (!ctx) return;
  try {
    await ctx.store.removeEntry(circuitId, entryId);
  } catch {
  }
}

// src/server/account-store.ts
import { getCache as getCache3 } from "@vercel/functions";
var ACCOUNT_TTL_SEC = 60 * 60 * 24 * 30;
var SNAPSHOT_KEY = "snapshot:v1";
var cachedAccountCtx = null;
function isSharedAccountStoreEnabled() {
  if (typeof process === "undefined") return false;
  return Boolean(getUpstashCredentials(process.env) || process.env?.VERCEL === "1");
}
function getActiveAccountStoreBackend() {
  if (typeof process === "undefined") return "memory";
  if (getUpstashCredentials(process.env)) return "upstash";
  if (process.env?.VERCEL === "1") return "vercel-cache";
  return "memory";
}
function getAccountCacheContext() {
  if (typeof process === "undefined") return null;
  if (cachedAccountCtx) return cachedAccountCtx;
  const creds = getUpstashCredentials(process.env);
  if (creds) {
    cachedAccountCtx = {
      cache: createUpstashRestCache(creds, globalThis.fetch, "fow:acct:"),
      backend: "upstash"
    };
    return cachedAccountCtx;
  }
  if (process.env?.VERCEL !== "1") return null;
  try {
    cachedAccountCtx = {
      cache: getCache3({ namespace: "fow-accounts" }),
      backend: "vercel-cache"
    };
    return cachedAccountCtx;
  } catch {
    return null;
  }
}
async function loadSharedAccountSnapshot(cacheOverride) {
  const cache = cacheOverride || getAccountCacheContext()?.cache;
  if (!cache) return null;
  try {
    const raw = await cache.get(SNAPSHOT_KEY);
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.users)) return null;
    return raw;
  } catch {
    return null;
  }
}
async function saveSharedAccountSnapshot(snapshot, cacheOverride) {
  const ctx = cacheOverride || getAccountCacheContext();
  if (!ctx) return false;
  try {
    const opts = ctx.backend === "upstash" ? void 0 : { ttl: ACCOUNT_TTL_SEC };
    await ctx.cache.set(SNAPSHOT_KEY, snapshot, opts);
    return true;
  } catch (err) {
    console.warn(`[AccountStore] Failed to persist account snapshot to ${ctx.backend}:`, err);
    return false;
  }
}

// src/server/ice-servers.ts
var DEFAULT_STUN_ICE_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" }
];
var CLOUDFLARE_TURN_TTL_SEC = 86400;
var CLOUDFLARE_CACHE_TTL_MS = 12 * 60 * 60 * 1e3;
var cachedCloudflareTurn = null;
function parseTurnUrls(raw) {
  if (!raw) return [];
  return raw.split(",").map((entry) => entry.trim()).filter((entry) => entry.length > 0 && /^(turns?:|stuns?:)/i.test(entry));
}
function hasTurnEntry(iceServers) {
  return iceServers.some((server) => {
    const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
    return urls.some((u) => typeof u === "string" && /^turns?:/i.test(u.trim()));
  });
}
async function resolveServerIceServers(env = process.env, fetchImpl = globalThis.fetch) {
  const tokenId = env.CLOUDFLARE_TURN_TOKEN_ID?.trim();
  const apiToken = env.CLOUDFLARE_TURN_API_TOKEN?.trim();
  if (tokenId && apiToken && typeof fetchImpl === "function") {
    const now = Date.now();
    if (cachedCloudflareTurn && cachedCloudflareTurn.tokenId === tokenId && now < cachedCloudflareTurn.expiresAtMs) {
      return {
        iceServers: cachedCloudflareTurn.iceServers.map((s) => ({ ...s })),
        hasTurn: hasTurnEntry(cachedCloudflareTurn.iceServers),
        provider: "cloudflare",
        ttlSeconds: CLOUDFLARE_TURN_TTL_SEC
      };
    }
    try {
      const endpoint = `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(tokenId)}/credentials/generate-ice-servers`;
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ ttl: CLOUDFLARE_TURN_TTL_SEC })
      });
      if (response.ok) {
        const data = await response.json();
        const rawList = Array.isArray(data?.iceServers) ? data.iceServers : data?.iceServers ? [data.iceServers] : [];
        if (rawList.length > 0) {
          const merged = [...DEFAULT_STUN_ICE_SERVERS.map((s) => ({ ...s })), ...rawList];
          cachedCloudflareTurn = {
            tokenId,
            iceServers: merged,
            expiresAtMs: now + CLOUDFLARE_CACHE_TTL_MS
          };
          return {
            iceServers: merged.map((s) => ({ ...s })),
            hasTurn: hasTurnEntry(merged),
            provider: "cloudflare",
            ttlSeconds: CLOUDFLARE_TURN_TTL_SEC
          };
        }
      }
    } catch {
    }
  }
  const staticTurnUrls = parseTurnUrls(env.TURN_URLS);
  if (staticTurnUrls.length > 0) {
    const turnEntry = {
      urls: staticTurnUrls.length === 1 ? staticTurnUrls[0] : staticTurnUrls
    };
    if (env.TURN_USERNAME?.trim()) {
      turnEntry.username = env.TURN_USERNAME.trim();
    }
    if (env.TURN_CREDENTIAL?.trim()) {
      turnEntry.credential = env.TURN_CREDENTIAL.trim();
    }
    const merged = [...DEFAULT_STUN_ICE_SERVERS.map((s) => ({ ...s })), turnEntry];
    return {
      iceServers: merged,
      hasTurn: hasTurnEntry(merged),
      provider: "static",
      ttlSeconds: 3600
    };
  }
  return {
    iceServers: DEFAULT_STUN_ICE_SERVERS.map((s) => ({ ...s })),
    hasTurn: false,
    provider: "stun-only",
    ttlSeconds: 3600
  };
}

// src/server/setup-store.ts
import { getCache as getCache4 } from "@vercel/functions";
var SETUP_TTL_SEC = 60 * 60 * 24 * 30;
var cachedSetupNamespace = null;
var cachedSetupBackend = null;
function isSharedSetupStoreEnabled() {
  if (typeof process === "undefined") return false;
  return Boolean(getUpstashCredentials(process.env) || process.env?.VERCEL === "1");
}
function getSetupCache() {
  if (typeof process === "undefined") return null;
  if (cachedSetupNamespace && cachedSetupBackend) {
    return { cache: cachedSetupNamespace, backend: cachedSetupBackend };
  }
  const creds = getUpstashCredentials(process.env);
  if (creds) {
    cachedSetupNamespace = createUpstashRestCache(creds, globalThis.fetch, "fow:setup:");
    cachedSetupBackend = "upstash";
    return { cache: cachedSetupNamespace, backend: cachedSetupBackend };
  }
  if (process.env?.VERCEL !== "1") return null;
  try {
    cachedSetupNamespace = getCache4({ namespace: "fow-car-setups" });
    cachedSetupBackend = "vercel-cache";
    return { cache: cachedSetupNamespace, backend: cachedSetupBackend };
  } catch {
    return null;
  }
}
function setupsKey(userId) {
  return `setups:${encodeURIComponent(userId)}`;
}
async function loadSharedUserSetups(userId) {
  const ctx = getSetupCache();
  if (!ctx) return null;
  try {
    const raw = await ctx.cache.get(setupsKey(userId));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return null;
  }
}
async function saveSharedUserSetups(userId, presets) {
  const ctx = getSetupCache();
  if (!ctx) return;
  try {
    const opts = ctx.backend === "upstash" ? void 0 : { ttl: SETUP_TTL_SEC };
    await ctx.cache.set(setupsKey(userId), presets, opts);
  } catch {
  }
}

// src/server/api-dispatcher.ts
var ADMIN_LOGIN_ATTEMPTS = /* @__PURE__ */ new Map();
function checkAdminLoginRateLimit(ip) {
  const now = Date.now();
  const entry = ADMIN_LOGIN_ATTEMPTS.get(ip);
  if (!entry || now > entry.resetAt) {
    ADMIN_LOGIN_ATTEMPTS.set(ip, { count: 1, resetAt: now + 15 * 60 * 1e3 });
    return true;
  }
  if (entry.count >= 10) return false;
  entry.count += 1;
  return true;
}
function getAllCircuitIds() {
  return Object.keys(CIRCUIT_HOMOLOGATION);
}
async function hydrateSharedAccounts(db) {
  if (!isSharedAccountStoreEnabled()) return;
  const snapshot = await loadSharedAccountSnapshot();
  if (snapshot) db.hydrateSharedAccountSnapshot(snapshot);
}
async function persistSharedAccounts(db) {
  if (!isSharedAccountStoreEnabled()) return;
  await saveSharedAccountSnapshot(db.exportSharedAccountSnapshot());
}
async function hydrateSharedLeaderboardsForAdmin(db, circuitId) {
  if (!isSharedLeaderboardEnabled()) return;
  if (circuitId) {
    const entries = await loadSharedLeaderboardEntries(circuitId);
    if (entries && entries.length > 0) db.mergeSharedLeaderboardEntries(circuitId, entries);
    return;
  }
  const all = await loadAllSharedLeaderboardEntries(getAllCircuitIds());
  if (!all) return;
  for (const [cid, entries] of Object.entries(all)) {
    db.mergeSharedLeaderboardEntries(cid, entries);
  }
}
function getRequestClientIp(req) {
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.trim()) return fwd.split(",")[0].trim();
  return req.socket?.remoteAddress || "unknown";
}
async function readJsonBody(req) {
  const preParsed = req.body;
  if (preParsed !== void 0) {
    if (typeof preParsed === "string") {
      try {
        return preParsed ? JSON.parse(preParsed) : {};
      } catch {
        return null;
      }
    }
    if (typeof Buffer !== "undefined" && Buffer.isBuffer(preParsed)) {
      try {
        const text = preParsed.toString("utf-8");
        return text ? JSON.parse(text) : {};
      } catch {
        return null;
      }
    }
    if (typeof preParsed === "object" && preParsed !== null) {
      return preParsed;
    }
  }
  if (req.readableEnded) {
    return {};
  }
  return new Promise((resolve) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 50 * 1024 * 1024) {
        req.destroy();
        resolve(null);
      }
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        resolve(null);
      }
    });
    req.on("error", () => resolve(null));
  });
}
function resolveApiPathname(req, url) {
  const rawPath = url.pathname || "";
  const isRewriteTarget = rawPath === "/api/[...route]" || rawPath === "/api/[...route].js" || rawPath === "/api/%5B...route%5D" || rawPath === "/api/%5B...route%5D.js" || rawPath === "/api/handler" || rawPath === "/api/index";
  if (isRewriteTarget) {
    const qPath = url.searchParams.get("__apiPath");
    if (qPath) {
      return `/api/${qPath.replace(/^\/+/, "")}`;
    }
    const reqQuery = req.query;
    const paramPath = reqQuery?.__apiPath ?? reqQuery?.["...route"] ?? reqQuery?.route;
    if (Array.isArray(paramPath) && paramPath.length > 0) {
      return `/api/${paramPath.join("/").replace(/^\/+/, "")}`;
    }
    if (typeof paramPath === "string" && paramPath.length > 0) {
      return `/api/${paramPath.replace(/^\/+/, "")}`;
    }
    const origHeader = req.headers["x-vercel-original-url"];
    if (typeof origHeader === "string" && origHeader.startsWith("/api/")) {
      try {
        return new URL(origHeader, "http://localhost").pathname;
      } catch {
      }
    }
  }
  return rawPath;
}
function parseCookies(cookieHeader) {
  const list = {};
  if (!cookieHeader) return list;
  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const idx = pair.indexOf("=");
    if (idx < 0) continue;
    const key = pair.substring(0, idx).trim();
    const val = pair.substring(idx + 1).trim();
    try {
      list[key] = decodeURIComponent(val);
    } catch {
      list[key] = val;
    }
  }
  return list;
}
function getRequestSessionToken(req, url, cookies) {
  return (req.headers.authorization || "").replace(/^Bearer\s+/, "") || cookies["fullofwater_session"] || cookies["session_token"] || url.searchParams.get("token") || "";
}
function resolveRequestAccount(req, url, cookies, db) {
  const token = getRequestSessionToken(req, url, cookies);
  if (!token) return null;
  const auth = db.getAccountBySession(token);
  return auth.success && auth.account ? { token, auth } : null;
}
function sendUnauthorized(res, message = "Sign in to continue.") {
  sendJson(res, 401, { success: false, message });
}
function sendForbidden(res, message = "Admin authorization required.") {
  sendJson(res, 403, { success: false, message });
}
function parseBoundedInteger(value, fallback, min, max) {
  const parsed = Number.parseInt(value || "", 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}
function buildSessionCookieHeader(token, maxAgeSeconds = 30 * 24 * 60 * 60, isSecure = false) {
  const parts = [
    `fullofwater_session=${encodeURIComponent(token)}`,
    "Path=/",
    `Max-Age=${maxAgeSeconds}`,
    "SameSite=Lax"
  ];
  if (isSecure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}
function sendJson(res, statusCode, data, extraHeaders, originHeader) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.setHeader("Access-Control-Allow-Origin", originHeader || "*");
  if (originHeader) {
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, Cookie");
  res.setHeader("Access-Control-Allow-Credentials", "true");
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      res.setHeader(k, v);
    }
  }
  res.end(JSON.stringify(data));
}
async function handleApiRequest(req, res, db = globalDriverDatabase) {
  const url = new URL(req.url || "", `http://${req.headers.host || "localhost"}`);
  const pathname = resolveApiPathname(req, url);
  const isSecure = req.headers["x-forwarded-proto"] === "https" || Boolean(req.socket?.encrypted);
  const cookies = parseCookies(req.headers.cookie);
  if (req.method === "OPTIONS") {
    const originHeader = typeof req.headers.origin === "string" ? req.headers.origin : void 0;
    sendJson(res, 204, null, void 0, originHeader);
    return true;
  }
  if (pathname === "/api/health" && req.method === "GET") {
    sendJson(res, 200, {
      success: true,
      ok: true,
      vercel: process.env.VERCEL === "1",
      hasRuntimeCache: isSharedSignalStoreEnabled(),
      timestamp: Date.now()
    });
    return true;
  }
  if (pathname === "/api/auth/register" && req.method === "POST") {
    const body = await readJsonBody(req);
    if (!body || !body.driverTag) {
      sendJson(res, 400, { success: false, message: "Missing driverTag in request body." });
      return true;
    }
    await hydrateSharedAccounts(db);
    const result = db.register(body, !!body.isGuest);
    if (result.success) await persistSharedAccounts(db);
    const headers = {};
    if (result.success && result.sessionToken) {
      headers["Set-Cookie"] = buildSessionCookieHeader(result.sessionToken, 30 * 24 * 60 * 60, isSecure);
    }
    sendJson(res, result.success ? 200 : 400, result, headers);
    return true;
  }
  if (pathname === "/api/auth/login" && req.method === "POST") {
    const body = await readJsonBody(req);
    if (!body || !body.driverTagOrEmail) {
      sendJson(res, 400, { success: false, message: "Missing driverTagOrEmail." });
      return true;
    }
    await hydrateSharedAccounts(db);
    const result = db.login(body);
    const headers = {};
    if (result.success && result.sessionToken) {
      headers["Set-Cookie"] = buildSessionCookieHeader(result.sessionToken, 30 * 24 * 60 * 60, isSecure);
    }
    sendJson(res, result.success ? 200 : 401, result, headers);
    return true;
  }
  if (pathname === "/api/auth/logout" && req.method === "POST") {
    const token = (req.headers.authorization || "").replace(/^Bearer\s+/, "") || cookies["fullofwater_session"] || cookies["session_token"] || url.searchParams.get("token") || "";
    if (token) {
      db.deleteSession(token);
    }
    const clearCookie = `fullofwater_session=; Path=/; Max-Age=0; SameSite=Lax${isSecure ? "; Secure" : ""}`;
    sendJson(res, 200, { success: true, message: "Logged out successfully." }, { "Set-Cookie": clearCookie });
    return true;
  }
  if (pathname === "/api/auth/send-code" && req.method === "POST") {
    const body = await readJsonBody(req);
    if (!body || !body.email) {
      sendJson(res, 400, { success: false, message: "Missing email." });
      return true;
    }
    const result = db.sendVerificationCode(body.email);
    sendJson(res, result.success ? 200 : 400, result);
    return true;
  }
  if (pathname === "/api/auth/verify-code" && req.method === "POST") {
    const body = await readJsonBody(req);
    if (!body || !body.email || !body.code) {
      sendJson(res, 400, { success: false, message: "Missing email or code." });
      return true;
    }
    const ok = db.verifyEmail(body.email, body.code);
    sendJson(res, ok ? 200 : 400, {
      success: ok,
      message: ok ? "Email successfully verified!" : "Invalid or expired verification code."
    });
    return true;
  }
  if (pathname === "/api/auth/profile" && req.method === "GET") {
    const token = (req.headers.authorization || "").replace(/^Bearer\s+/, "") || url.searchParams.get("token") || cookies["fullofwater_session"] || cookies["session_token"] || "";
    const driverTag = url.searchParams.get("tag") || "";
    if (token) {
      const result = db.getAccountBySession(token);
      if (result.success) {
        const headers = {
          "Set-Cookie": buildSessionCookieHeader(token, 30 * 24 * 60 * 60, isSecure)
        };
        sendJson(res, 200, result, headers);
        return true;
      }
      if (!driverTag) {
        sendJson(res, 404, result);
        return true;
      }
    }
    if (driverTag) {
      const data = db.getDriverProfile(driverTag);
      if (!data) {
        sendJson(res, 404, { success: false, message: "Driver tag not found." });
      } else {
        sendJson(res, 200, { success: true, ...data });
      }
      return true;
    }
    sendJson(res, 400, { success: false, message: "Missing token, session cookie, or tag query parameter." });
    return true;
  }
  if (pathname === "/api/auth/claim-guest" && req.method === "POST") {
    const body = await readJsonBody(req);
    if (!body || !body.guestTag || !body.newDriverTag || !body.email) {
      sendJson(res, 400, { success: false, message: "Missing guestTag, newDriverTag, or email." });
      return true;
    }
    await hydrateSharedAccounts(db);
    const result = db.claimGuestAccount(body);
    if (result.success) await persistSharedAccounts(db);
    const headers = {};
    if (result.success && result.sessionToken) {
      headers["Set-Cookie"] = buildSessionCookieHeader(result.sessionToken, 30 * 24 * 60 * 60, isSecure);
    }
    sendJson(res, result.success ? 200 : 400, result, headers);
    return true;
  }
  if (pathname === "/api/admin/login" && req.method === "POST") {
    const configuredSecret = process.env.ADMIN_SECRET?.trim();
    if (!configuredSecret) {
      sendJson(res, 404, { success: false, message: "Admin key login is not enabled." });
      return true;
    }
    const clientIp = getRequestClientIp(req);
    if (!checkAdminLoginRateLimit(clientIp)) {
      sendJson(res, 429, { success: false, message: "Too many admin login attempts. Try again later." });
      return true;
    }
    const body = await readJsonBody(req);
    const supplied = typeof body?.secret === "string" ? body.secret : "";
    const expectedBuf = Buffer.from(configuredSecret, "utf-8");
    const suppliedBuf = Buffer.from(supplied, "utf-8");
    const valid = expectedBuf.length === suppliedBuf.length && crypto2.timingSafeEqual(expectedBuf, suppliedBuf);
    if (!valid) {
      sendJson(res, 401, { success: false, message: "Invalid admin key." });
      return true;
    }
    await hydrateSharedAccounts(db);
    const auth = db.ensureDeveloperOwnerSession();
    await persistSharedAccounts(db);
    const headers = {};
    if (auth.sessionToken) {
      headers["Set-Cookie"] = buildSessionCookieHeader(auth.sessionToken, 30 * 24 * 60 * 60, isSecure);
    }
    sendJson(res, 200, auth, headers);
    return true;
  }
  if (pathname.startsWith("/api/admin/")) {
    await hydrateSharedAccounts(db);
  }
  const authenticatedSession = resolveRequestAccount(req, url, cookies, db);
  if (pathname === "/api/social/state" && req.method === "GET") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const social = db.getSocialAccountState(authenticatedSession.auth.account.id);
    sendJson(res, 200, { success: Boolean(social), social: social || void 0 });
    return true;
  }
  if (pathname === "/api/social/customization" && req.method === "POST") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody(req);
    if (!body || typeof body !== "object") {
      sendJson(res, 400, { success: false, message: "Invalid customization payload." });
      return true;
    }
    const social = db.updateCustomization(authenticatedSession.auth.account.id, body);
    sendJson(res, social ? 200 : 404, { success: Boolean(social), social: social || void 0 });
    return true;
  }
  if (pathname === "/api/shop/purchase" && req.method === "POST") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody(req);
    if (!body?.cosmeticId) {
      sendJson(res, 400, { success: false, message: "Missing cosmeticId." });
      return true;
    }
    const result = db.purchaseCosmetic(authenticatedSession.auth.account.id, body.cosmeticId);
    sendJson(res, result.success ? 200 : 400, result);
    return true;
  }
  if (pathname === "/api/shop/checkout" && req.method === "POST") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody(req);
    if (!body?.productId || body.paymentMethod !== "test") {
      sendJson(res, 400, { success: false, message: "A product and local test payment method are required." });
      return true;
    }
    const result = db.checkoutProduct(authenticatedSession.auth.account.id, body);
    sendJson(res, result.success ? 200 : 400, result);
    return true;
  }
  if (pathname === "/api/chat/history" && req.method === "GET") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const scope = url.searchParams.get("scope") === "room" ? "room" : "global";
    const roomCode = url.searchParams.get("room") || void 0;
    const limit = parseBoundedInteger(url.searchParams.get("limit"), 50, 1, 100);
    const messages = db.getChatHistory(scope, roomCode, limit);
    sendJson(res, 200, { success: true, messages });
    return true;
  }
  if (pathname === "/api/chat/send" && req.method === "POST") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody(req);
    if (!body || body.scope !== "global" && body.scope !== "room") {
      sendJson(res, 400, { success: false, message: "Chat scope must be global or room." });
      return true;
    }
    const result = db.sendChatMessage(authenticatedSession.auth.account.id, body.scope, body.roomCode, body.body || "");
    sendJson(res, result.success ? 200 : 400, result);
    return true;
  }
  if (pathname === "/api/admin/overview" && req.method === "GET") {
    if (!authenticatedSession) {
      sendJson(res, 401, {
        success: false,
        message: "Sign in to continue.",
        adminSecretEnabled: Boolean(process.env.ADMIN_SECRET?.trim())
      });
      return true;
    }
    const userId = authenticatedSession.auth.account.id;
    await hydrateSharedLeaderboardsForAdmin(db);
    const overview = db.getAdminOverview(userId, {
      leaderboardBackend: getActiveLeaderboardBackend(),
      accountBackend: getActiveAccountStoreBackend(),
      signalBackend: isSharedSignalStoreEnabled() ? "vercel-cache" : "memory",
      setupBackend: isSharedSetupStoreEnabled() ? "shared" : "memory",
      runtime: process.env.VERCEL === "1" ? "vercel" : "local",
      adminSecretEnabled: Boolean(process.env.ADMIN_SECRET?.trim())
    });
    if (!overview) {
      sendForbidden(res);
      return true;
    }
    const audit = db.listAuditLog(userId, 30) || [];
    sendJson(res, 200, { success: true, overview, audit });
    return true;
  }
  if (pathname === "/api/admin/users" && req.method === "GET") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    await hydrateSharedLeaderboardsForAdmin(db);
    const users = db.listAdminUsers(authenticatedSession.auth.account.id);
    if (!users) {
      sendForbidden(res);
      return true;
    }
    sendJson(res, 200, { success: true, users });
    return true;
  }
  if (pathname === "/api/admin/times" && req.method === "GET") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const circuitId = url.searchParams.get("circuit") || void 0;
    const vehicleClass = url.searchParams.get("class") || void 0;
    const status = url.searchParams.get("status") || "all";
    const rawSort = url.searchParams.get("sort") || "newest";
    const sort = rawSort === "fastest" || rawSort === "suspicious" ? rawSort : "newest";
    const search = url.searchParams.get("search") || "";
    const limit = parseBoundedInteger(url.searchParams.get("limit"), 200, 1, 500);
    await hydrateSharedLeaderboardsForAdmin(db, circuitId);
    const result = db.listAdminTimes(authenticatedSession.auth.account.id, circuitId, search, limit, {
      vehicleClass,
      status,
      sort
    });
    if (!result) {
      sendForbidden(res);
      return true;
    }
    sendJson(res, 200, { success: true, ...result });
    return true;
  }
  if (pathname === "/api/admin/times/detail" && req.method === "GET") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const circuitId = url.searchParams.get("circuit") || "";
    const entryId = url.searchParams.get("entryId") || "";
    if (!circuitId || !entryId) {
      sendJson(res, 400, { success: false, message: "circuit and entryId are required." });
      return true;
    }
    await hydrateSharedLeaderboardsForAdmin(db, circuitId);
    const initial = db.getAdminLapDetail(authenticatedSession.auth.account.id, circuitId, entryId);
    if (!initial) {
      sendJson(res, 404, { success: false, message: "Timed entry not found or unauthorized." });
      return true;
    }
    let detail = initial;
    if (!detail.ghostSummary && detail.entry.hasGhostTrajectory) {
      const entryFrames = await loadSharedEntryGhost(circuitId, entryId);
      const sharedFrames = entryFrames && entryFrames.length > 0 ? entryFrames : detail.entry.rank === 1 ? await loadSharedWorldRecordGhost(
        circuitId,
        detail.entry.vehicleClass || "GTE",
        detail.entry.weather || "clear"
      ) : null;
      if (sharedFrames && sharedFrames.length > 0) {
        const enriched = db.getAdminLapDetail(authenticatedSession.auth.account.id, circuitId, entryId, sharedFrames);
        if (enriched) detail = enriched;
      }
    }
    sendJson(res, 200, { success: true, ...detail });
    return true;
  }
  if (pathname === "/api/admin/times/ghost" && req.method === "GET") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const adminId = authenticatedSession.auth.account.id;
    const circuitId = url.searchParams.get("circuit") || "";
    const entryId = url.searchParams.get("entryId") || "";
    if (!circuitId || !entryId) {
      sendJson(res, 400, { success: false, message: "circuit and entryId are required." });
      return true;
    }
    if (!db.listAdminUsers(adminId)) {
      sendForbidden(res);
      return true;
    }
    const frames = await loadSharedEntryGhost(circuitId, entryId) || db.getAdminEntryGhost(adminId, circuitId, entryId);
    if (!frames || frames.length === 0) {
      sendJson(res, 404, { success: false, message: "No ghost trajectory stored for this lap." });
      return true;
    }
    const safeName = `${circuitId}_${entryId}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80);
    sendJson(res, 200, { circuitId, entryId, frameCount: frames.length, frames }, {
      "Content-Disposition": `attachment; filename="ghost_${safeName}.json"`
    });
    return true;
  }
  if (pathname === "/api/admin/times/update" && req.method === "POST") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody(req);
    if (!body?.circuitId || !body.entryId || !body.reason) {
      sendJson(res, 400, { success: false, message: "circuitId, entryId, and reason are required." });
      return true;
    }
    await hydrateSharedLeaderboardsForAdmin(db, body.circuitId);
    const result = db.updateLeaderboardTime(authenticatedSession.auth.account.id, {
      circuitId: body.circuitId,
      entryId: body.entryId,
      lapTimeMs: body.lapTimeMs,
      topSpeedKmh: body.topSpeedKmh,
      vehicleClass: body.vehicleClass,
      weather: body.weather,
      verificationStatus: body.verificationStatus,
      reviewNote: body.reviewNote,
      clearGhost: body.clearGhost,
      reason: body.reason
    });
    if (result.success && result.entry) {
      await updateSharedLeaderboardEntry(body.circuitId, body.entryId, result.entry);
      if (result.clearedGhostKey) {
        await removeSharedEntryGhost(body.circuitId, body.entryId);
        await removeSharedWorldRecordGhost(
          result.clearedGhostKey.circuitId,
          result.clearedGhostKey.vehicleClass,
          result.clearedGhostKey.weather
        );
      }
      await persistSharedAccounts(db);
    }
    sendJson(res, result.success ? 200 : result.message === "Admin authorization required." ? 403 : 400, result);
    return true;
  }
  if (pathname === "/api/admin/times/delete" && req.method === "POST") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody(req);
    if (!body?.circuitId || !body.entryId || !body.reason) {
      sendJson(res, 400, { success: false, message: "Circuit, timed entry, and moderation reason are required." });
      return true;
    }
    await hydrateSharedLeaderboardsForAdmin(db, body.circuitId);
    const result = db.deleteLeaderboardTime(authenticatedSession.auth.account.id, body.circuitId, body.entryId, body.reason);
    if (result.success) {
      await removeSharedLeaderboardEntry(body.circuitId, body.entryId);
      await persistSharedAccounts(db);
    }
    sendJson(res, result.success ? 200 : result.message === "Admin authorization required." ? 403 : 400, result);
    return true;
  }
  if (pathname === "/api/admin/times/bulk-delete" && req.method === "POST") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody(req);
    if (!Array.isArray(body?.targets) || body.targets.length === 0 || !body.reason) {
      sendJson(res, 400, { success: false, message: "targets[] and reason are required." });
      return true;
    }
    await hydrateSharedLeaderboardsForAdmin(db);
    const result = db.bulkDeleteLeaderboardTimes(authenticatedSession.auth.account.id, body.targets, body.reason);
    if (result.deleted > 0) {
      for (const target of body.targets) {
        if (target?.circuitId && target?.entryId) {
          await removeSharedLeaderboardEntry(target.circuitId, target.entryId);
        }
      }
      for (const ghost of result.clearedGhostKeys) {
        await removeSharedWorldRecordGhost(ghost.circuitId, ghost.vehicleClass, ghost.weather);
      }
      await persistSharedAccounts(db);
    }
    sendJson(res, result.success ? 200 : result.message === "Admin authorization required." ? 403 : 400, result);
    return true;
  }
  if (pathname === "/api/admin/chat" && req.method === "GET") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const limit = parseBoundedInteger(url.searchParams.get("limit"), 100, 1, 200);
    const messages = db.listAdminChat(authenticatedSession.auth.account.id, limit);
    if (!messages) {
      sendForbidden(res);
      return true;
    }
    sendJson(res, 200, { success: true, messages });
    return true;
  }
  if (pathname === "/api/admin/chat/moderate" && req.method === "POST") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody(req);
    if (!body?.messageId || body.action !== "delete" && body.action !== "restore" || !body.reason) {
      sendJson(res, 400, { success: false, message: "Message, action, and moderation reason are required." });
      return true;
    }
    const result = db.moderateChatMessage(authenticatedSession.auth.account.id, body.messageId, body.action, body.reason);
    if (result.success) await persistSharedAccounts(db);
    sendJson(res, result.success ? 200 : result.message === "Admin authorization required." ? 403 : 400, result);
    return true;
  }
  if (pathname === "/api/admin/users/mute" && req.method === "POST") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody(req);
    if (!body?.userId || !body.reason || typeof body.minutes !== "number" || !Number.isFinite(body.minutes)) {
      sendJson(res, 400, { success: false, message: "Driver, duration, and moderation reason are required." });
      return true;
    }
    const result = db.setChatMute(authenticatedSession.auth.account.id, body.userId, body.minutes, body.reason);
    if (result.success) await persistSharedAccounts(db);
    sendJson(res, result.success ? 200 : result.message === "Admin authorization required." ? 403 : 400, result);
    return true;
  }
  if (pathname === "/api/admin/users/update" && req.method === "POST") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody(req);
    if (!body?.userId || !body.reason) {
      sendJson(res, 400, { success: false, message: "userId and reason are required." });
      return true;
    }
    await hydrateSharedLeaderboardsForAdmin(db);
    const result = db.updateUserAccount(authenticatedSession.auth.account.id, {
      userId: body.userId,
      driverTag: body.driverTag,
      displayName: body.displayName,
      countryCode: body.countryCode,
      email: body.email,
      isDeveloper: body.isDeveloper,
      isGuest: body.isGuest,
      reason: body.reason
    });
    if (result.success) await persistSharedAccounts(db);
    sendJson(res, result.success ? 200 : result.message === "Admin authorization required." ? 403 : 400, result);
    return true;
  }
  if (pathname === "/api/admin/users/ban" && req.method === "POST") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody(req);
    if (!body?.userId || typeof body.banned !== "boolean" || !body.reason) {
      sendJson(res, 400, { success: false, message: "userId, banned, and reason are required." });
      return true;
    }
    await hydrateSharedLeaderboardsForAdmin(db);
    const result = db.setUserBan(
      authenticatedSession.auth.account.id,
      body.userId,
      body.banned,
      body.reason,
      Boolean(body.purgeLaps)
    );
    if (result.success) {
      if (body.banned && body.purgeLaps && result.driverTag) {
        await removeSharedLeaderboardEntriesByDriver(getAllCircuitIds(), result.driverTag, body.userId);
      }
      await persistSharedAccounts(db);
    }
    sendJson(res, result.success ? 200 : result.message === "Admin authorization required." ? 403 : 400, result);
    return true;
  }
  if (pathname === "/api/admin/users/delete" && req.method === "POST") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody(req);
    if (!body?.userId || !body.reason) {
      sendJson(res, 400, { success: false, message: "userId and reason are required." });
      return true;
    }
    await hydrateSharedLeaderboardsForAdmin(db);
    const result = db.deleteUserAccount(
      authenticatedSession.auth.account.id,
      body.userId,
      body.reason,
      body.purgeLaps !== false,
      body.driverTag
    );
    if (result.success) {
      if (body.purgeLaps !== false && result.driverTag) {
        await removeSharedLeaderboardEntriesByDriver(getAllCircuitIds(), result.driverTag, body.userId);
      }
      await persistSharedAccounts(db);
    }
    sendJson(res, result.success ? 200 : result.message === "Admin authorization required." ? 403 : 400, result);
    return true;
  }
  if (pathname === "/api/admin/economy/adjust" && req.method === "POST") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody(req);
    if (!body?.userId || body.currency !== "credits" && body.currency !== "tokens" || typeof body.amount !== "number" || !Number.isFinite(body.amount) || !body.reason) {
      sendJson(res, 400, { success: false, message: "Driver, currency, amount, and adjustment reason are required." });
      return true;
    }
    const result = db.adjustCurrency(authenticatedSession.auth.account.id, body.userId, body.currency, body.amount, body.reason);
    if (result.success) await persistSharedAccounts(db);
    sendJson(res, result.success ? 200 : result.message === "Admin authorization required." ? 403 : 400, result);
    return true;
  }
  if (pathname === "/api/admin/membership/grant" && req.method === "POST") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody(req);
    if (!body?.userId || typeof body.days !== "number" || !Number.isFinite(body.days) || !body.reason) {
      sendJson(res, 400, { success: false, message: "Driver, duration, and grant reason are required." });
      return true;
    }
    const result = db.grantMembership(authenticatedSession.auth.account.id, body.userId, body.days, body.reason);
    if (result.success) await persistSharedAccounts(db);
    sendJson(res, result.success ? 200 : result.message === "Admin authorization required." ? 403 : 400, result);
    return true;
  }
  if (pathname === "/api/admin/cosmetics/grant" && req.method === "POST") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody(req);
    if (!body?.userId || !body.cosmeticId || !body.reason) {
      sendJson(res, 400, { success: false, message: "Driver, cosmetic, and grant reason are required." });
      return true;
    }
    const result = db.grantCosmeticToUser(authenticatedSession.auth.account.id, body.userId, body.cosmeticId, body.reason);
    if (result.success) await persistSharedAccounts(db);
    sendJson(res, result.success ? 200 : result.message === "Admin authorization required." ? 403 : 400, result);
    return true;
  }
  if (pathname === "/api/admin/rooms" && req.method === "GET") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const localRooms = db.listAdminRooms(authenticatedSession.auth.account.id);
    if (!localRooms) {
      sendForbidden(res);
      return true;
    }
    const sharedRooms = await listSharedPublicSignalRooms();
    const byCode = new Map(localRooms.map((r) => [r.roomCode, r]));
    if (sharedRooms) {
      for (const r of sharedRooms) {
        if (!byCode.has(r.roomCode)) {
          byCode.set(r.roomCode, {
            roomCode: r.roomCode,
            hostTag: r.hostTag,
            circuit: r.circuit,
            sessionStage: "lobby",
            lapCount: r.lapCount,
            driverCount: r.driverCount,
            maxDrivers: r.maxDrivers,
            collisionEnabled: false,
            isPublic: true,
            lastActivity: Date.now()
          });
        }
      }
    }
    sendJson(res, 200, { success: true, rooms: Array.from(byCode.values()) });
    return true;
  }
  if (pathname === "/api/admin/short-tags" && req.method === "GET") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const tags = db.listAuthorizedShortTags(authenticatedSession.auth.account.id);
    if (!tags) {
      sendForbidden(res);
      return true;
    }
    sendJson(res, 200, { success: true, tags });
    return true;
  }
  if (pathname === "/api/admin/short-tags" && req.method === "POST") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody(req);
    if (!body?.tag || typeof body.enabled !== "boolean" || !body.reason) {
      sendJson(res, 400, { success: false, message: "tag, enabled, and reason are required." });
      return true;
    }
    const result = db.setAuthorizedShortTag(authenticatedSession.auth.account.id, body.tag, body.enabled, body.reason);
    if (result.success) await persistSharedAccounts(db);
    sendJson(res, result.success ? 200 : result.message === "Admin authorization required." ? 403 : 400, result);
    return true;
  }
  if (pathname === "/api/admin/export" && req.method === "GET") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    await hydrateSharedLeaderboardsForAdmin(db);
    const snapshot = db.exportAdminSanitizedSnapshot(authenticatedSession.auth.account.id);
    if (!snapshot) {
      sendForbidden(res);
      return true;
    }
    sendJson(res, 200, snapshot, {
      "Content-Disposition": `attachment; filename="fullofwater-admin-export-${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}.json"`
    });
    return true;
  }
  if (pathname === "/api/admin/audit" && req.method === "GET") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const limit = parseBoundedInteger(url.searchParams.get("limit"), 100, 1, 200);
    const audit = db.listAuditLog(authenticatedSession.auth.account.id, limit);
    if (!audit) {
      sendForbidden(res);
      return true;
    }
    sendJson(res, 200, { success: true, audit });
    return true;
  }
  if (pathname === "/api/stats/telemetry" && req.method === "POST") {
    const body = await readJsonBody(req);
    if (!body || !body.driverTag) {
      sendJson(res, 400, { success: false, message: "Missing driverTag." });
      return true;
    }
    const telemetryNumbers = [body.deltaKm, body.flightTimeDeltaSeconds, body.currentSpeedKmh];
    if (telemetryNumbers.some((value) => value !== void 0 && (typeof value !== "number" || !Number.isFinite(value) || value < 0))) {
      sendJson(res, 400, { success: false, message: "Telemetry values must be finite, non-negative numbers." });
      return true;
    }
    if ((body.deltaKm || 0) > 100 || (body.flightTimeDeltaSeconds || 0) > 3600 || (body.currentSpeedKmh || 0) > 500) {
      sendJson(res, 400, { success: false, message: "Telemetry values exceed the accepted session bounds." });
      return true;
    }
    const telemetryTagKey = body.driverTag.trim().toLowerCase();
    const telemetryTargetRegistered = db.isRegisteredNonGuestAccount(body.driverTag);
    if (authenticatedSession?.auth.account && authenticatedSession.auth.account.driverTag.toLowerCase() !== telemetryTagKey) {
      if (!authenticatedSession.auth.account.isGuest || telemetryTargetRegistered) {
        sendJson(res, 403, { success: false, message: "Telemetry driverTag does not match the signed-in account." });
        return true;
      }
    }
    const rewardUserId = authenticatedSession?.auth.account?.driverTag.toLowerCase() === telemetryTagKey ? authenticatedSession.auth.account.id : void 0;
    const updated = db.updateDriverActivity(
      body.driverTag,
      body.deltaKm || 0,
      !!body.lapCompleted,
      !!body.isCleanLap,
      body.vehicleId || "",
      body.liveryName || "",
      body.flightTimeDeltaSeconds || 0,
      body.currentSpeedKmh || 0,
      rewardUserId
    );
    const social = rewardUserId ? db.getSocialAccountState(rewardUserId) : null;
    sendJson(res, updated ? 200 : 404, { success: Boolean(updated), stats: updated, social: social || void 0 });
    return true;
  }
  if (pathname === "/api/leaderboard" && req.method === "GET") {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    const circuitId = url.searchParams.get("circuit") || "nordschleife";
    const filter = {
      circuitId,
      vehicleClass: url.searchParams.get("class") || void 0,
      weather: url.searchParams.get("weather") || void 0,
      inputCategory: url.searchParams.get("input") || void 0,
      classLeadersOnly: url.searchParams.get("mode") === "class_leaders",
      limit: parseInt(url.searchParams.get("limit") || "50", 10),
      offset: parseInt(url.searchParams.get("offset") || "0", 10)
    };
    const sharedEntries = await loadSharedLeaderboardEntries(circuitId);
    if (sharedEntries && sharedEntries.length > 0) {
      db.mergeSharedLeaderboardEntries(circuitId, sharedEntries);
    }
    const results = db.queryLeaderboard(filter);
    sendJson(res, 200, {
      success: true,
      ...results,
      storageBackend: getActiveLeaderboardBackend()
    });
    return true;
  }
  if (pathname === "/api/laps/submit" && req.method === "POST") {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    const body = await readJsonBody(req);
    if (!body || !body.driverTag || !body.totalLapTimeMs) {
      sendJson(res, 400, { success: false, message: "Invalid lap submission payload." });
      return true;
    }
    if (isAutoGeneratedGuestTag(body.driverTag)) {
      const reason = "Set a driver tag or create an account in DRIVER to save laps.";
      sendJson(res, 403, {
        success: false,
        accepted: false,
        reason,
        message: reason,
        newPersonalBest: false,
        newWorldRecord: false
      });
      return true;
    }
    const targetTagKey = body.driverTag.trim().toLowerCase();
    const targetIsRegistered = db.isRegisteredNonGuestAccount(body.driverTag);
    let resolvedToken = body.sessionToken || authenticatedSession?.token;
    let shouldRefreshGuestCookie = false;
    const bodySession = body.sessionToken ? db.getAccountBySession(body.sessionToken) : null;
    if (body.sessionToken && (!bodySession?.success || !bodySession.account)) {
      if (targetIsRegistered) {
        sendJson(res, 401, { success: false, message: "Invalid lap submission session." });
        return true;
      }
      resolvedToken = void 0;
    }
    if (bodySession?.account && bodySession.account.driverTag.toLowerCase() !== targetTagKey) {
      if (!bodySession.account.isGuest || targetIsRegistered) {
        sendJson(res, 403, { success: false, message: "Lap driverTag does not match the signed-in account." });
        return true;
      }
      resolvedToken = void 0;
      shouldRefreshGuestCookie = true;
    }
    if (authenticatedSession?.auth.account && authenticatedSession.auth.account.driverTag.toLowerCase() !== targetTagKey) {
      if (!authenticatedSession.auth.account.isGuest || targetIsRegistered) {
        sendJson(res, 403, { success: false, message: "Lap driverTag does not match the active session." });
        return true;
      }
      resolvedToken = void 0;
      shouldRefreshGuestCookie = true;
    }
    if (targetIsRegistered && bodySession?.account?.driverTag.toLowerCase() !== targetTagKey && authenticatedSession?.auth.account?.driverTag.toLowerCase() !== targetTagKey) {
      sendJson(res, 401, { success: false, message: "Please sign in to submit laps for this registered driver tag." });
      return true;
    }
    const submission = {
      ...body,
      sessionToken: resolvedToken
    };
    const circuitKey = (submission.circuitId || "nordschleife").toLowerCase();
    const classKey = (submission.vehicleClass || "GTE").trim().toLowerCase() || "gte";
    const existingShared = await loadSharedLeaderboardEntries(circuitKey);
    const sharedOverallLeaderBeforeMs = existingShared && existingShared.length > 0 ? existingShared[0].lapTimeMs : Infinity;
    const sharedClassLeaderBeforeMs = existingShared ? existingShared.filter((item) => ((item.vehicleClass || "GTE").trim().toLowerCase() || "gte") === classKey).reduce((min, item) => Math.min(min, item.lapTimeMs), Infinity) : Infinity;
    if (existingShared && existingShared.length > 0) {
      db.mergeSharedLeaderboardEntries(circuitKey, existingShared);
    }
    const result = db.submitLap(submission);
    if (result.accepted && result.entry) {
      const saveStatus = await saveSharedLeaderboardEntryWithStatus(
        result.entry.circuitId,
        result.entry,
        submission.ghostTrajectory,
        result.newWorldRecord
      );
      result.storageBackend = saveStatus.backend;
      result.persistedShared = isSharedLeaderboardEnabled() ? saveStatus.persisted : true;
      if (saveStatus.persisted && saveStatus.entries.length > 0) {
        const mergedShared = saveStatus.entries;
        db.mergeSharedLeaderboardEntries(result.entry.circuitId, mergedShared);
        const entryTagKey = result.entry.driverTag.trim().toLowerCase();
        const updated = mergedShared.find(
          (item) => item.id === result.entry.id || item.driverTag.trim().toLowerCase() === entryTagKey && ((item.vehicleClass || "GTE").trim().toLowerCase() || "gte") === classKey
        );
        const classEntries = mergedShared.filter(
          (item) => ((item.vehicleClass || "GTE").trim().toLowerCase() || "gte") === classKey
        );
        const classRank = classEntries.findIndex(
          (item) => item.id === result.entry.id || item.driverTag.trim().toLowerCase() === entryTagKey && ((item.vehicleClass || "GTE").trim().toLowerCase() || "gte") === classKey
        ) + 1;
        if (updated) {
          result.leaderboardRank = updated.rank;
          result.deltaToLeaderMs = updated.deltaToLeaderMs;
          result.classWorldRecord = Boolean(result.newWorldRecord) && classRank === 1 && submission.totalLapTimeMs < sharedClassLeaderBeforeMs;
          result.overallWorldRecord = Boolean(result.newWorldRecord) && updated.rank === 1 && submission.totalLapTimeMs < sharedOverallLeaderBeforeMs;
          result.newWorldRecord = result.classWorldRecord;
        } else {
          result.classWorldRecord = false;
          result.overallWorldRecord = false;
          result.newWorldRecord = false;
        }
      } else if (isSharedLeaderboardEnabled() && !saveStatus.persisted) {
        result.classWorldRecord = false;
        result.overallWorldRecord = false;
        result.newWorldRecord = false;
      }
    }
    const socialAccount = (resolvedToken && bodySession?.account?.driverTag.toLowerCase() === targetTagKey ? bodySession.account : void 0) || (authenticatedSession?.auth.account?.driverTag.toLowerCase() === targetTagKey ? authenticatedSession.auth.account : void 0);
    const social = socialAccount ? db.getSocialAccountState(socialAccount.id) : null;
    const extraHeaders = {};
    if (result.accepted && result.entry && shouldRefreshGuestCookie && !targetIsRegistered) {
      const refreshedToken = db.issueGuestSessionToken(body.driverTag);
      if (refreshedToken) {
        extraHeaders["Set-Cookie"] = buildSessionCookieHeader(refreshedToken, 30 * 24 * 60 * 60, isSecure);
      }
    }
    sendJson(res, result.accepted ? 200 : 422, { ...result, social: social || void 0 }, extraHeaders);
    return true;
  }
  if (pathname === "/api/ghost/wr" && req.method === "GET") {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    const circuitId = url.searchParams.get("circuit") || "nordschleife";
    const vehicleClass = url.searchParams.get("class") || "GTE";
    const weather = url.searchParams.get("weather") || "clear";
    let ghost = db.getWorldRecordGhost(circuitId, vehicleClass, weather);
    if (!ghost) {
      const sharedFrames = await loadSharedWorldRecordGhost(circuitId, vehicleClass, weather);
      if (sharedFrames && sharedFrames.length > 0) {
        const sharedEntries = await loadSharedLeaderboardEntries(circuitId);
        if (sharedEntries && sharedEntries.length > 0) {
          db.mergeSharedLeaderboardEntries(circuitId, sharedEntries);
        }
        const leader = db.queryLeaderboard({ circuitId, vehicleClass, weather, limit: 1 }).entries[0];
        ghost = {
          hasGhost: true,
          circuitId: circuitId.toLowerCase(),
          vehicleClass,
          weather,
          lapTimeMs: leader ? leader.lapTimeMs : sharedFrames[sharedFrames.length - 1]?.timeMs || 0,
          driverTag: leader ? leader.driverTag : "",
          keyframes: sharedFrames
        };
      }
    }
    if (!ghost) {
      sendJson(res, 404, { success: false, message: "No world record ghost available." });
      return true;
    }
    sendJson(res, 200, { success: true, ghost });
    return true;
  }
  if (pathname === "/api/ghost/entry" && req.method === "GET") {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    const circuitId = (url.searchParams.get("circuit") || "").trim().toLowerCase();
    const entryId = (url.searchParams.get("entryId") || "").trim();
    if (!circuitId || !entryId) {
      sendJson(res, 400, { success: false, message: "circuit and entryId are required." });
      return true;
    }
    const sharedEntries = await loadSharedLeaderboardEntries(circuitId);
    if (sharedEntries && sharedEntries.length > 0) {
      db.mergeSharedLeaderboardEntries(circuitId, sharedEntries);
    }
    const match = db.findLeaderboardEntryWithBucketRank(circuitId, entryId);
    if (!match || match.bucketRank > MAX_STORED_GHOSTS_PER_CLASS) {
      sendJson(res, 404, { success: false, message: "No ghost trajectory available for this lap." });
      return true;
    }
    const { entry, bucketRank } = match;
    let frames = await loadSharedEntryGhost(circuitId, entryId);
    if (!frames || frames.length < 2) {
      frames = db.getPublicEntryGhost(circuitId, entryId)?.keyframes || null;
    }
    if ((!frames || frames.length < 2) && (bucketRank === 1 || entry.rank === 1)) {
      frames = await loadSharedWorldRecordGhost(
        circuitId,
        entry.vehicleClass || "GTE",
        entry.weather || "clear"
      );
    }
    if (!frames || frames.length < 2) {
      sendJson(res, 404, { success: false, message: "No ghost trajectory available for this lap." });
      return true;
    }
    sendJson(res, 200, {
      success: true,
      ghost: {
        hasGhost: true,
        entryId: entry.id,
        circuitId: entry.circuitId,
        vehicleId: entry.vehicleId,
        vehicleName: entry.vehicleName,
        vehicleClass: entry.vehicleClass,
        weather: entry.weather,
        rank: bucketRank,
        lapTimeMs: entry.lapTimeMs,
        lapTimeFormatted: entry.lapTimeFormatted,
        driverTag: entry.driverTag,
        keyframes: frames
      }
    });
    return true;
  }
  if (pathname === "/api/signal/rooms" && req.method === "GET") {
    const sharedRooms = await listSharedPublicSignalRooms();
    sendJson(res, 200, { success: true, rooms: sharedRooms ?? db.listPublicSignalRooms() });
    return true;
  }
  if (pathname === "/api/signal/join" && req.method === "POST") {
    const body = await readJsonBody(req);
    if (!body || !body.roomCode || !body.peerId) {
      sendJson(res, 400, { success: false, message: "Missing roomCode or peerId." });
      return true;
    }
    const src = body.roomConfig ?? body;
    const roomConfig = src && (src.circuit || typeof src.lapCount === "number" || typeof src.collisionEnabled === "boolean" || typeof src.maxDrivers === "number" || typeof src.isPublic === "boolean" || src.sessionStage) ? {
      circuit: src.circuit,
      lapCount: src.lapCount,
      collisionEnabled: src.collisionEnabled,
      maxDrivers: src.maxDrivers,
      isPublic: src.isPublic,
      sessionStage: src.sessionStage
    } : void 0;
    const result = await joinSharedSignalRoom(body.roomCode, body.peerId, body.driverTag, !!body.isHost, roomConfig) ?? db.joinSignalRoom(body.roomCode, body.peerId, body.driverTag, !!body.isHost, roomConfig);
    sendJson(res, 200, result);
    return true;
  }
  if (pathname === "/api/signal/leave" && req.method === "POST") {
    const body = await readJsonBody(req);
    if (!body || !body.roomCode || !body.peerId) {
      sendJson(res, 400, { success: false, message: "Missing roomCode or peerId." });
      return true;
    }
    const result = await leaveSharedSignalRoom(body.roomCode, body.peerId) ?? db.leaveSignalRoom(body.roomCode, body.peerId);
    sendJson(res, 200, result);
    return true;
  }
  if (pathname === "/api/signal/send" && req.method === "POST") {
    const body = await readJsonBody(req);
    if (!body || !body.roomCode || !body.from || !body.type) {
      sendJson(res, 400, { success: false, message: "Missing roomCode, from, or type in payload." });
      return true;
    }
    const result = await sendSharedSignalMessage(body.roomCode, body.from, body.to, body.type, body.payload) ?? db.sendSignalMessage(body.roomCode, body.from, body.to, body.type, body.payload);
    sendJson(res, result.success ? 200 : 404, result);
    return true;
  }
  if (pathname === "/api/signal/poll" && req.method === "GET") {
    const room = url.searchParams.get("room") || "";
    const peerId = url.searchParams.get("peerId") || "";
    if (!room || !peerId) {
      sendJson(res, 400, { success: false, message: "Missing room or peerId query parameters." });
      return true;
    }
    const result = await pollSharedSignalMessages(room, peerId) ?? db.pollSignalMessages(room, peerId);
    sendJson(res, 200, result);
    return true;
  }
  if (pathname === "/api/ice-servers" && req.method === "GET") {
    const resolved = await resolveServerIceServers();
    res.setHeader("Cache-Control", "private, max-age=300");
    sendJson(res, 200, {
      success: true,
      ...resolved
    });
    return true;
  }
  if (pathname === "/api/setups" && req.method === "GET") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const userId = authenticatedSession.auth.account.id;
    const vehicleId = url.searchParams.get("vehicleId") || void 0;
    const shared = await loadSharedUserSetups(userId);
    if (shared && shared.length > 0 && db.getUserCarSetups(userId).length === 0) {
      db.replaceUserCarSetups(userId, shared);
    }
    const presets = db.getUserCarSetups(userId, vehicleId);
    sendJson(res, 200, { success: true, presets });
    return true;
  }
  if (pathname === "/api/setups" && req.method === "POST") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const userId = authenticatedSession.auth.account.id;
    const body = await readJsonBody(req);
    if (!body?.vehicleId || !body?.name || !body?.setup) {
      sendJson(res, 400, { success: false, message: "Missing vehicleId, name, or setup payload." });
      return true;
    }
    const shared = await loadSharedUserSetups(userId);
    if (shared && shared.length > 0 && db.getUserCarSetups(userId).length === 0) {
      db.replaceUserCarSetups(userId, shared);
    }
    const result = db.saveUserCarSetup(userId, body.vehicleId, body.name, body.setup, body.presetId);
    if (result.success && result.presets) {
      await saveSharedUserSetups(userId, result.presets);
    }
    sendJson(res, result.success ? 200 : 400, result);
    return true;
  }
  if (pathname === "/api/setups/delete" && req.method === "POST") {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const userId = authenticatedSession.auth.account.id;
    const body = await readJsonBody(req);
    if (!body?.presetId) {
      sendJson(res, 400, { success: false, message: "Missing presetId." });
      return true;
    }
    const shared = await loadSharedUserSetups(userId);
    if (shared && shared.length > 0 && db.getUserCarSetups(userId).length === 0) {
      db.replaceUserCarSetups(userId, shared);
    }
    const result = db.deleteUserCarSetup(userId, body.presetId);
    if (result.success && result.presets) {
      await saveSharedUserSetups(userId, result.presets);
    }
    const filtered = result.success && result.presets && body.vehicleId ? result.presets.filter((p) => p.vehicleId === body.vehicleId) : result.presets;
    sendJson(res, result.success ? 200 : 400, { ...result, presets: filtered });
    return true;
  }
  return false;
}

// api/handler.ts
async function handler(req, res) {
  try {
    const handled = await handleApiRequest(req, res);
    if (!handled) {
      res.statusCode = 404;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ success: false, message: "API route not found" }));
    }
  } catch (error) {
    console.error("Vercel API error:", error);
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ success: false, message: "Internal Server Error" }));
  }
}
export {
  handler as default
};
