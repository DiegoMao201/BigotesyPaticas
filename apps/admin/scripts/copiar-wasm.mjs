// Copia el lector de códigos (WebAssembly) a public/vendor para servirlo desde el mismo dominio
// (la política de contenido no permite CDN) y comprueba su huella contra la que publica el paquete.
import {createHash} from 'node:crypto';
import {copyFileSync, mkdirSync, readFileSync, realpathSync} from 'node:fs';
import path from 'node:path';
const zx = path.join(path.dirname(realpathSync('node_modules/barcode-detector')), 'zxing-wasm');
const origen = path.join(zx, 'dist/reader/zxing_reader.wasm');
const {ZXING_WASM_SHA256} = await import('barcode-detector/ponyfill');
const huella = createHash('sha256').update(readFileSync(origen)).digest('hex');
const esperada = typeof ZXING_WASM_SHA256 === 'string' ? ZXING_WASM_SHA256 : ZXING_WASM_SHA256?.reader;
if (esperada && esperada !== huella) { console.error('La huella del lector no coincide:', esperada, huella); process.exit(1); }
mkdirSync('public/vendor', {recursive: true});
copyFileSync(origen, 'public/vendor/zxing_reader.wasm');
console.log('lector copiado', huella.slice(0, 16), esperada ? 'huella verificada' : 'sin huella publicada');
