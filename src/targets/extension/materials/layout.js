export function documentLayout(kind, layout) {
  const letter = kind === 'coverLetter';
  const base = letter ? 12 : 9;
  const size = Number(layout?.size);
  return {
    font: ['CMU Serif', 'Charter'].includes(layout?.font) ? layout.font : '',
    size: Number.isInteger(size) && size >= (letter ? 11 : 9) && size <= (letter ? 14 : 13) ? size : base,
    spacing: [1, 1.15, 1.3].includes(Number(layout?.spacing)) ? Number(layout.spacing) : 1,
  };
}
