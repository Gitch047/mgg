// Plain matching for the Court Directory picker. A query may be a magistrate
// or judge's name, a court name, or a court location such as "Milimani" or
// "Nairobi". All curated links in a matching court stay grouped together.
import type { CourtDirectoryRow, CourtHearingLinkRow } from './mmg-types';

export type HearingLinkMatch = { court: CourtDirectoryRow; link: CourtHearingLinkRow };

function normalize(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

export function findCourtLinks(courts: CourtDirectoryRow[], query: string): HearingLinkMatch[] {
  const needle = normalize(query);
  const matches: HearingLinkMatch[] = [];
  for (const court of courts) {
    const courtSearch = normalize(`${court.name} ${court.location ?? ''}`);
    for (const link of court.links) {
      const haystack = `${courtSearch} ${normalize(link.officialName)}`;
      if (!needle || haystack.includes(needle)) matches.push({ court, link });
    }
  }
  return matches;
}
