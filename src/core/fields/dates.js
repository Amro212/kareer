export function formatMonthDayYear(value) {
  const text = String(value ?? '').trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (!iso && !slash) return '';
  const year = iso ? iso[1] : slash[3];
  const month = (iso ? iso[2] : slash[1]).padStart(2, '0');
  const day = (iso ? iso[3] : slash[2]).padStart(2, '0');
  const date = new Date(`${year}-${month}-${day}T00:00:00Z`);
  return year !== '0000' && date.getUTCDate() === Number(day) ? `${month}/${day}/${year}` : '';
}

export function formatIsoDate(value) {
  const fullDate = formatMonthDayYear(value);
  if (!fullDate) return '';
  const [month, day, year] = fullDate.split('/');
  return `${year}-${month}-${day}`;
}
