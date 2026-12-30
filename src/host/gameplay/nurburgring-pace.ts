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
    GT4: trim(123.189, 127, .908, 268),
  },
  nordschleife: {
    'Formula 1': trim(330, 344, .667, 320),
    Hypercar: trim(355, 364, .895, 323),
    LMP2: trim(370, 380, .89, 304),
    LMP3: trim(387, 396, .918, 286),
    GT3: trim(397, 406, .932, 285),
    GT4: trim(435, 445, .88, 260),
  },
  '24h': {
    'Formula 1': trim(401, 417, .71, 320),
    Hypercar: trim(440, 451, .912, 323),
    LMP2: trim(459, 471, .905, 304),
    LMP3: trim(479, 490, .938, 286),
    GT3: trim(492.741, 503, .943, 285),
    GT4: trim(540.245, 552, .887, 260),
  }
};

export function nurburgringPace(track:string, vehicleClass:string) {
  return profiles[track]?.[vehicleClass==='GTP' ? 'Hypercar' : vehicleClass];
}
