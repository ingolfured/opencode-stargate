// Red portrait first page, blue landscape second page. ASCII offsets are byte offsets.
export function twoPagePdf() {
  const stream = (color) => {
    const content = color + " rg 0 0 200 200 re f\n"
    return "<< /Length " + content.length + " >>\nstream\n" + content + "endstream"
  }
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /Resources << >> >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 200] /Contents 5 0 R >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 6 0 R >>",
    stream("1 0 0"),
    stream("0 0 1"),
  ]
  let pdf = "%PDF-1.4\n"
  let table = "xref\n0 7\n0000000000 65535 f \n"
  for (const [index, obj] of objects.entries()) {
    table += String(pdf.length).padStart(10, "0") + " 00000 n \n"
    pdf += index + 1 + " 0 obj\n" + obj + "\nendobj\n"
  }
  return pdf + table + "trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n" + pdf.length + "\n%%EOF\n"
}
