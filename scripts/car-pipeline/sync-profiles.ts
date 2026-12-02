import fs from 'node:fs';
import path from 'node:path';
import { VehicleRegistry } from '../../src/common/vehicle-registry';
import { getVehicleBoPOverlays } from '../../src/common/vehicle-bop';

const outRoot = path.resolve(process.cwd(), 'public/assets/cars');

for (const entry of VehicleRegistry.getAllVehicles()) {
  const dir = path.join(outRoot, entry.id);
  fs.mkdirSync(dir, { recursive: true });
  const profilePath = path.join(dir, 'profile.json');
  // Preserve baseline porsche_992_rsr/profile.json directory naming as well
  fs.writeFileSync(profilePath, JSON.stringify(entry, null, 2) + '\n');

  const bops = getVehicleBoPOverlays(entry.id);
  for (const bop of bops) {
    const shortName = bop.id.startsWith(`${entry.id}_`)
      ? bop.id.slice(entry.id.length + 1)
      : bop.id;
    fs.writeFileSync(path.join(dir, `${shortName}.bop.json`), JSON.stringify(bop, null, 2) + '\n');
  }
}

// Also mirror 992 RSR BoPs under public/assets/cars/porsche_992_rsr/ as documented in 1.md
const rsrDir = path.join(outRoot, 'porsche_992_rsr');
fs.mkdirSync(rsrDir, { recursive: true });
for (const bop of getVehicleBoPOverlays('porsche_911_rsr_19_992')) {
  const fileKey = bop.id.replace(/^porsche_911_rsr_/, '');
  fs.writeFileSync(path.join(rsrDir, `${fileKey}.bop.json`), JSON.stringify(bop, null, 2) + '\n');
}

console.log(`Synced ${VehicleRegistry.getAllVehicles().length} vehicle profiles & BoP overlays.`);
