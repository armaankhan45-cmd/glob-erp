const { parseVehicleText } = require('../src/services/vehicleDocReader');

describe('parseVehicleText', () => {
  test('tax invoice style, labels with colons', () => {
    const r = parseVehicleText(`TAX INVOICE\nModel: TATA SIGNA 4832 BSVI 10X2\nChassis No: MAT566136T1H24001\nEngine No: B6.7B62320D14162H64616434\nColour: WHITE`);
    expect(r.chassis_no).toBe('MAT566136T1H24001');
    expect(r.engine_no).toBe('B67B62320D14162H64616434');
    expect(r.model).toBe('TATA SIGNA 4832 BSVI 10X2');
    expect(r.found).toHaveLength(3);
  });
  test('RC style abbreviations and a table layout (value on next line)', () => {
    const r = parseVehicleText(`Chassis No.\nMA1TA2GHXK2B12345\nEngine No.\nGN4C12345\nMaker's Class / Model\nMAHINDRA BOLERO PIKUP`);
    expect(r.chassis_no).toBe('MA1TA2GHXK2B12345');
    expect(r.engine_no).toBe('GN4C12345');
    expect(r.model).toBe('MAHINDRA BOLERO PIKUP');
  });
  test('"Ch No" / "Eng No" abbreviations', () => {
    const r = parseVehicleText('Ch No: MAT448089K2B09876   Eng No: 497TC12AB345678');
    expect(r.chassis_no).toBe('MAT448089K2B09876');
    expect(r.engine_no).toBe('497TC12AB345678');
  });
  test('falls back to a 17-character VIN when the label is unreadable', () => {
    const r = parseVehicleText('some noisy text MAT566136T1H24001 more noise');
    expect(r.chassis_no).toBe('MAT566136T1H24001');
    expect(r.guessed).toEqual(['chassis_no']);
  });
  test('does not mistake engine capacity for the engine number', () => {
    const r = parseVehicleText('Engine Capacity: 2956 cc\nEngine No: ABC123456789');
    expect(r.engine_no).toBe('ABC123456789');
  });
  test('empty or unrelated text finds nothing', () => {
    expect(parseVehicleText('hello world').found).toEqual([]);
    expect(parseVehicleText('').found).toEqual([]);
  });
});

describe('extractFromFile (OCR of a photo)', () => {
  test('reads chassis, engine and model from an image', async () => {
    const sharp = require('sharp');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="450"><rect width="100%" height="100%" fill="white"/>
      <g font-family="DejaVu Sans, Arial, sans-serif" font-size="30" fill="#111">
      <text x="40" y="70">Model: TATA SIGNA 4832 BSVI</text><text x="40" y="150">Chassis No: MAT566136T1H24001</text>
      <text x="40" y="230">Engine No: B67B62320D14162H64616434</text></g></svg>`;
    const img = await sharp(Buffer.from(svg)).rotate(2, { background: '#eee' }).blur(0.6).jpeg({ quality: 60 }).toBuffer();
    const r = await require('../src/services/vehicleDocReader').extractFromFile(img, 'image/jpeg');
    expect(r.method).toBe('ocr');
    expect(r.chassis_no).toBe('MAT566136T1H24001');
    expect(r.engine_no).toBe('B67B62320D14162H64616434');
    expect(r.model).toMatch(/^TATA SIGNA 4832/); // OCR can drop a trailing letter on a degraded photo
  }, 60000);
});
