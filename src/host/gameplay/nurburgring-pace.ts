// Dry clear-air targets in seconds. See docs/nurburgring-pace.md for
// measured sessions vs extrapolations. Never advance a car by lap time.
type Trim = {
  qualifying: number;
  race: number;
  grip: number;
  vmax: number;
};
function trim(qualifying:number, race:number, grip:number, vmax:number): Trim {
  return { qualifying, race, grip, vmax };
}
const profiles: Record<string,Record<string,Trim>> = {
  gp_strecke: {
    'Formula 1': trim(85.269, 89.5, .90, 335),
    Hypercar: trim(101, 104, .96, 330),
    LMP2: trim(105.197, 108, .96, 308),
    LMP3: trim(110.479, 113, .96, 292),
    GT3: trim(114.29, 117, .94, 298),
    GTE: trim(114.8, 117.5, .94, 298),
    GT2: trim(117.5, 120.5, .92, 305),
    'SP-X': trim(116.5, 119.5, .93, 290),
    Cup: trim(118.2, 121.0, .92, 285),
    GT4: trim(123.189, 127, .908, 268),
    TCR: trim(125.5, 129.0, .89, 250),
    SP3T: trim(127.0, 130.5, .88, 248),
    VT2: trim(132.0, 135.5, .86, 244),
  },
  nordschleife: {
    'Formula 1': trim(330, 344, .667, 320),
    Hypercar: trim(355, 364, .895, 323),
    LMP2: trim(370, 380, .89, 304),
    LMP3: trim(387, 396, .918, 286),
    GT3: trim(397, 406, .932, 285),
    GTE: trim(399, 408, .93, 285),
    GT2: trim(410, 420, .91, 296),
    'SP-X': trim(406, 416, .918, 282),
    Cup: trim(413, 422, .91, 276),
    GT4: trim(435, 445, .88, 260),
    TCR: trim(446, 456, .87, 244),
    SP3T: trim(454, 464, .86, 242),
    VT2: trim(476, 488, .84, 236),
  },
  '24h': {
    'Formula 1': trim(401, 417, .71, 320),
    Hypercar: trim(440, 451, .912, 323),
    LMP2: trim(459, 471, .905, 304),
    LMP3: trim(479, 490, .938, 286),
    GT3: trim(492.741, 503, .943, 285),
    GTE: trim(495, 505, .94, 285),
    GT2: trim(508, 520, .92, 296),
    'SP-X': trim(505, 517, .925, 282),
    Cup: trim(512, 524, .915, 276),
    GT4: trim(540.245, 552, .887, 260),
    TCR: trim(554, 566, .875, 244),
    SP3T: trim(564, 577, .865, 242),
    VT2: trim(592, 606, .845, 236),
  }
};

export function nurburgringPace(track:string, vehicleClass:string) {
  return profiles[track]?.[vehicleClass==='GTP' ? 'Hypercar' : vehicleClass];
}
