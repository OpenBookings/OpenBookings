// Missing from @types/pdfkit.
declare module "pdfkit/standard-fonts/*" {
  const font: object;
  export default font;
}
