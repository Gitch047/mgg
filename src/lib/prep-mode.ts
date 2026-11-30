// Automatic prep dates store their lead time in CalendarEvent.prepLeadDays.
// Notes are now purely human text: no hidden tag lives there any more.
export function prepModeLabel(prepLeadDays: number | null | undefined): string {
  if (typeof prepLeadDays !== 'number' || !Number.isInteger(prepLeadDays) || prepLeadDays < 0) {
    return 'Manual prep';
  }
  return `Automatic prep — ${prepLeadDays} working day${prepLeadDays === 1 ? '' : 's'} before`;
}
