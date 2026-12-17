// Copies the latest Grove Field web build into FieldKit so the Tickets tab can
// open it as a lightweight pop-out walk.
const fs = require('fs');
const path = require('path');

const source = process.env.GROVE_FIELD_DIST
  ? path.resolve(process.env.GROVE_FIELD_DIST)
  : path.resolve(__dirname, '../../techtasker/apps/field/dist');
const destination = path.resolve(__dirname, '../grove-field');

if (!fs.existsSync(path.join(source, 'index.html'))) {
  console.error(`Grove Field build not found at ${source}.`);
  console.error('Build it first: npm --prefix ../techtasker run build -w @grove/field');
  process.exit(1);
}

fs.rmSync(destination, { recursive: true, force: true });
fs.mkdirSync(destination, { recursive: true });
fs.cpSync(source, destination, { recursive: true });
console.log(`Grove Field bundle copied to ${destination}`);
