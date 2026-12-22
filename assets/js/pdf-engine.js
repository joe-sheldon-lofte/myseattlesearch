// Classic browser script. Load the local QR generator before this script.
class PDFEngine {
  static qr(url) {
    if (!/^https?:\/\//i.test(url)) throw new Error('Invalid QR link.');
    const code = qrcode(0, 'M');
    code.addData(new URL(url).href, 'Byte');
    try {
      code.make();
    } catch {
      throw new Error('Scenario too long for a QR code. Shorten the text fields.');
    }
    return code;
  }

  static drawQR(doc, { url, page = 0, x, y, size }) {
    const { PDFString, rgb } = PDFLib;
    const sheet = doc.getPage(page);
    if (![x, y, size].every(Number.isFinite) || size <= 0 || x < 0 || y < 0 ||
        x + size > sheet.getWidth() || y + size > sheet.getHeight()) {
      throw new Error('Invalid QR placement.');
    }
    const qr = this.qr(url);
    const count = qr.getModuleCount();
    const unit = size / (count + 8); // Four modules of quiet zone on every side.
    sheet.drawRectangle({ x, y, width: size, height: size, color: rgb(1, 1, 1) });
    for (let row = 0; row < count; row++) {
      for (let col = 0; col < count;) {
        if (!qr.isDark(row, col)) {
          col++;
          continue;
        }
        const start = col;
        while (col < count && qr.isDark(row, col)) col++;
        sheet.drawRectangle({
          x: x + (start + 4) * unit, y: y + size - (row + 5) * unit,
          width: (col - start) * unit, height: unit, color: rgb(0, 0, 0)
        });
      }
    }
    const link = doc.context.obj({
      Type: 'Annot', Subtype: 'Link', Rect: [x, y, x + size, y + size],
      Border: [0, 0, 0], A: { S: 'URI', URI: PDFString.of(new URL(url).href.replace(/[()]/g, c => c === '(' ? '%28' : '%29')) }
    });
    sheet.node.addAnnot(doc.context.register(link));
  }

  static async generatePDF({ template, filename = 'Document.pdf', fields, layout, qrCode, download = true }) {
    const response = await fetch(template, { credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error('PDF template unavailable (' + response.status + ').');
    const doc = await PDFLib.PDFDocument.load(await response.arrayBuffer());
    const form = doc.getForm();
    const names = new Set(form.getFields().map(field => field.getName()));
    for (const name of Object.keys(fields)) {
      if (!names.delete(name)) throw new Error('Missing PDF field: ' + name);
    }
    if (names.size) throw new Error('Unexpected PDF fields: ' + [...names].join(', '));

    const { StandardFonts, drawText, rgb, degrees } = PDFLib;
    const regular = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    if (layout && (doc.getPageCount() !== 1 ||
        doc.getPage(0).getWidth() !== layout.pageSize[0] ||
        doc.getPage(0).getHeight() !== layout.pageSize[1])) {
      throw new Error('Unexpected PDF page dimensions.');
    }
    for (const [name, value] of Object.entries(fields)) {
      const field = form.getTextField(name);
      const text = String(value ?? '').normalize('NFC');
      // The mapped appearance fits text to its rectangle before flattening.
      if (layout && text.length > field.getMaxLength()) field.removeMaxLength();
      field.setText(text);
      if (!layout) {
        field.updateAppearances(regular);
        continue;
      }
      const spec = layout.fields[name];
      const font = spec.bold ? bold : regular;
      field.updateAppearances(font, (_, widget) => {
        const rect = widget.getRectangle();
        if (['x', 'y', 'width', 'height'].some(key => rect[key] !== spec[key])) {
          throw new Error('PDF layout mismatch: ' + name);
        }
        if (!text) return [];
        // A PDF Tj operator uses unkerned advances. Measuring a whole
        // string with kerning can clip repeated pairs such as "Te".
        const width = Array.from(text).reduce((sum, char) => sum + font.widthOfTextAtSize(char, 1), 0);
        const size = Math.min(spec.fontSize, (spec.width - 4) / width);
        const color = Number(spec.color);
        return drawText(font.encodeText(text), {
          font: font.name, size,
          color: rgb((color >> 16) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255),
          x: spec.align === 'right' ? spec.width - width * size - 2 : 2,
          y: (spec.height - font.heightAtSize(size, { descender: false })) / 2,
          rotate: degrees(0), xSkew: degrees(0), ySkew: degrees(0)
        });
      });
    }
    form.flatten({ updateFieldAppearances: false });
    if (qrCode) this.drawQR(doc, qrCode);
    const bytes = await doc.save();
    if (download) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      a.download = filename;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }
    return bytes;
  }
}
