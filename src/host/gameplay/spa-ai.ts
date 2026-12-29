// Spa's measured lap distances, in metres. Positive is driver left.
// Use a fraction of the available lane so width edits retain wheel clearance.
// The straight before each corner is part of the line, including across the lap seam.
const line: [number, number][] = [
  [0, .88], [342, .94], [397, -.55], [454, .93], // La Source
  [790, -.72], [960, -.92], [1055, .94], [1155, -.96], [1205, -.84],
  [1300, .92], [1420, -.87], [1625, -.62], // Eau Rouge, Raidillon, Kemmel
  [2020, .75], [2330, .94], [2440, -.92], [2515, .9], [2580, .82],
  [2665, -.89], [2760, .92], // Les Combes, Malmedy
  [2940, .94], [3090, -.86], [3190, .7], [3245, -.73], [3310, .88],
  [3410, -.88], [3720, -.94], [3850, .9], [3950, -.45], [4100, .89],
  [4220, -.91], // Bruxelles, No Name, Pouhon
  [4410, .92], [4530, -.91], [4680, .92], [4780, -.8],
  [4880, .87], [4970, -.9], [5060, .84], [5205, -.89], [5340, .92],
  [5580, -.7], [5790, -.93], [5910, .82], [6070, -.95],
  [6200, .92], [6350, -.88], // Stavelot to Blanchimont
  [6500, -.5], [6680, .94], [6748, -.8], [6806, .82], [6870, -.72],
];

export function spaLineFraction(distance: number, length: number): number {
  const index = line.findIndex(([d]) => d > distance);
  const [a, x] = line[index < 0 ? line.length - 1 : index - 1];
  const [b, y] = index < 0 ? [length, line[0][1]] : line[index];
  const t = (distance - a) / (b - a);
  return x + (y - x) * t * t * (3 - 2 * t);
}

// Dry GT3 corner envelopes in km/h. Unrestricted sections use available power.
// These tuning targets compensate for local curvature spikes in the track spline.
const corners: [number, number, number][] = [
  [383, 403, 65], // La Source
  [2410, 2455, 128], [2495, 2525, 120], [2640, 2670, 141], // Les Combes
  [3015, 3090, 90], [3285, 3310, 129], // Bruxelles, No Name
  [3810, 3860, 179], [4050, 4100, 192], // Pouhon
  [4495, 4530, 130], [4655, 4690, 136], // Fagnes
  [4940, 4970, 125], [5150, 5190, 161], // Stavelot
  [6740, 6754, 72], [6795, 6812, 68], // Bus Stop
];

export function spaCornerLimit(distance: number): number {
  const corner = corners.find(([start, end]) => distance >= start && distance <= end);
  return corner ? corner[2] / 3.6 : Infinity;
}
