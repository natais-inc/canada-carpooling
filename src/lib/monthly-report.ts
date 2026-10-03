/**
 * CarpoolWork — monthly employer report (e-mailed on the 1st of each month).
 *
 * Figures for one completed usage month, counted exactly like the invoice:
 * "active participants" uses the same query as invoicing.ts, so the report and
 * the invoice can never disagree. Carpools, kilometres and participants are
 * MEASURED from logged trips. Parking and CO2 are ESTIMATES derived from the
 * shared assumptions in impact.ts, and are labelled as such wherever shown.
 */
import { prisma } from '@/lib/db';
import { distinctParticipants } from '@/lib/invoicing';
import { measuredImpact } from '@/lib/impact';

export type MonthlyReport = {
  companyId: string;
  companyName: string;
  year: number;
  month: number; // 1–12
  enrolledMembers: number; // ACTIVE memberships when the report is built
  activeParticipants: number; // billing basis for the month
  carpools: number; // carpool days logged in the month (measured)
  kmShared: number; // measured
  parkingSpaceDays: number; // ESTIMATE — car-days kept off the site's parking
  co2Kg: number; // ESTIMATE
  avgCommuteKm: number; // one-way, as declared by the employer
};

/** Month boundaries — same convention as invoicing.closeMonth (server time). */
export function monthRange(year: number, month: number): { from: Date; to: Date } {
  return { from: new Date(year, month - 1, 1), to: new Date(year, month, 1) };
}

/** The last completed month relative to `now`. */
export function previousMonth(now: Date = new Date()): { year: number; month: number } {
  const d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return { year: d.getFullYear(), month: d.getMonth() + 1 };
}

/** Parse "YYYY-MM"; only months strictly before the current one are accepted. */
export function parsePeriod(raw: string | null, now: Date = new Date()): { year: number; month: number } | null {
  if (!raw) return null;
  const m = /^(\d{4})-(\d{2})$/.exec(raw);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  const currentMonthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  if (monthRange(year, month).from >= currentMonthStart) return null;
  return { year, month };
}

export async function buildMonthlyReport(
  company: { id: string; name: string; avgCommuteKm: number },
  year: number,
  month: number,
): Promise<MonthlyReport> {
  const { from, to } = monthRange(year, month);
  const [enrolledMembers, carpools, activeParticipants] = await Promise.all([
    prisma.companyMembership.count({ where: { companyId: company.id, status: 'ACTIVE' } }),
    prisma.carpoolLog.count({ where: { companyId: company.id, date: { gte: from, lt: to } } }),
    distinctParticipants(company.id, from, to),
  ]);
  const impact = measuredImpact(carpools, company.avgCommuteKm);
  return {
    companyId: company.id,
    companyName: company.name,
    year,
    month,
    enrolledMembers,
    activeParticipants,
    carpools,
    kmShared: impact.kmShared,
    parkingSpaceDays: impact.carsRemoved,
    co2Kg: impact.co2Kg,
    avgCommuteKm: company.avgCommuteKm,
  };
}
