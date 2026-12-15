const fs = require('node:fs');
const path = require('node:path');

function loadDracoEncoder() {
  const encoderPath = path.resolve(__dirname, '../../public/draco/draco_encoder.js');
  const code = fs.readFileSync(encoderPath, 'utf8');
  const mod = { exports: {} };
  const fn = new Function(
    'module',
    'exports',
    'require',
    '__dirname',
    '__filename',
    `${code}\nreturn DracoEncoderModule;`
  );
  const DracoEncoderModule = fn(mod, mod.exports, require, path.dirname(encoderPath), encoderPath);
  return new Promise((resolve) => {
    DracoEncoderModule().then((draco) => {
      delete draco.then;
      resolve(draco);
    });
  });
}

async function main() {
  const manifestPath = process.argv[2];
  if (!manifestPath) {
    throw new Error('Usage: node draco_encode_helper.cjs <manifest.json>');
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const rawBin = fs.readFileSync(manifest.binPath);
  const draco = await loadDracoEncoder();

  const outChunks = [];
  const encodedResults = [];

  for (const job of manifest.jobs) {
    const posF32 = new Float32Array(
      rawBin.buffer,
      rawBin.byteOffset + job.posOffset,
      job.vertCount * 3
    ).slice();
    const normF32 =
      job.normOffset >= 0
        ? new Float32Array(rawBin.buffer, rawBin.byteOffset + job.normOffset, job.vertCount * 3).slice()
        : null;
    const uvF32 =
      job.uvOffset >= 0
        ? new Float32Array(rawBin.buffer, rawBin.byteOffset + job.uvOffset, job.vertCount * 2).slice()
        : null;
    const idxU32 = new Uint32Array(
      rawBin.buffer,
      rawBin.byteOffset + job.idxOffset,
      job.triCount * 3
    ).slice();

    const builder = new draco.MeshBuilder();
    const mesh = new draco.Mesh();

    builder.AddFacesToMesh(mesh, job.triCount, idxU32);
    const posAttrId = builder.AddFloatAttributeToMesh(
      mesh,
      draco.POSITION,
      job.vertCount,
      3,
      posF32
    );
    const normAttrId = normF32
      ? builder.AddFloatAttributeToMesh(mesh, draco.NORMAL, job.vertCount, 3, normF32)
      : -1;
    const uvAttrId = uvF32
      ? builder.AddFloatAttributeToMesh(mesh, draco.TEX_COORD, job.vertCount, 2, uvF32)
      : -1;

    const encoder = new draco.Encoder();
    encoder.SetEncodingMethod(draco.MESH_EDGEBREAKER_ENCODING);
    encoder.SetSpeedOptions(8, 8);
    encoder.SetAttributeQuantization(draco.POSITION, 14);
    if (normAttrId >= 0) encoder.SetAttributeQuantization(draco.NORMAL, 10);
    if (uvAttrId >= 0) encoder.SetAttributeQuantization(draco.TEX_COORD, 12);

    const t0 = Date.now();
    const encodedData = new draco.DracoInt8Array();
    const encodedLen = encoder.EncodeMeshToDracoBuffer(mesh, encodedData);
    if (job.triCount > 5000 || Date.now() - t0 > 500) {
      console.log(`  [draco] job=${job.id} tris=${job.triCount} -> ${encodedLen}B in ${Date.now() - t0}ms`);
    }
    if (encodedLen <= 0) {
      throw new Error(`Draco encode failed for job ${job.id}`);
    }

    const buf = Buffer.allocUnsafe(encodedLen);
    for (let i = 0; i < encodedLen; i++) {
      buf[i] = encodedData.GetValue(i) & 0xff;
    }

    const offset = outChunks.reduce((acc, b) => acc + b.length, 0);
    outChunks.push(buf);
    const pad = (4 - (buf.length % 4)) % 4;
    if (pad > 0) outChunks.push(Buffer.alloc(pad));

    encodedResults.push({
      id: job.id,
      byteOffset: offset,
      byteLength: encodedLen,
      posAttrId,
      normAttrId,
      uvAttrId,
    });

    draco.destroy(encodedData);
    draco.destroy(encoder);
    draco.destroy(mesh);
    draco.destroy(builder);
  }

  fs.writeFileSync(manifest.outBinPath, Buffer.concat(outChunks));
  fs.writeFileSync(manifest.outMetaPath, JSON.stringify(encodedResults));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
