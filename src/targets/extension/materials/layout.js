export const additionalFontSources = {
  Roboto: {
    normal: 'pdfmake/build/fonts/Roboto/Roboto-Regular.ttf',
    bold: 'pdfmake/build/fonts/Roboto/Roboto-Medium.ttf',
    italics: 'pdfmake/build/fonts/Roboto/Roboto-Italic.ttf',
    bolditalics: 'pdfmake/build/fonts/Roboto/Roboto-MediumItalic.ttf',
  },
  'Liberation Sans': {
    normal: 'pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf',
    bold: 'pdfjs-dist/standard_fonts/LiberationSans-Bold.ttf',
    italics: 'pdfjs-dist/standard_fonts/LiberationSans-Italic.ttf',
    bolditalics: 'pdfjs-dist/standard_fonts/LiberationSans-BoldItalic.ttf',
  },
};
export const documentFonts = ['CMU Serif', 'Charter', ...Object.keys(additionalFontSources)];
export const defaultDocumentFont = kind => kind === 'coverLetter' ? 'Charter' : 'CMU Serif';

export function documentLayout(kind, layout) {
  const letter = kind === 'coverLetter';
  const base = letter ? 12 : 9;
  const size = Number(layout?.size);
  return {
    font: documentFonts.includes(layout?.font) && layout.font !== defaultDocumentFont(kind) ? layout.font : '',
    size: Number.isInteger(size) && size >= (letter ? 11 : 9) && size <= (letter ? 14 : 13) ? size : base,
    spacing: [1, 1.15, 1.3].includes(Number(layout?.spacing)) ? Number(layout.spacing) : 1,
  };
}
