/**
 * CarpoolWork — email sending (Phase 4/5).
 * Provider-agnostic wrapper over Resend's REST API. Fails soft: with no
 * RESEND_API_KEY configured it becomes a no-op (logs and returns skipped), so
 * the app keeps working and links stay usable until email is turned on.
 *
 * Required env to enable sending:
 *   RESEND_API_KEY   — Resend API key
 *   EMAIL_FROM       — e.g. "CarpoolWork <no-reply@carpoolwork.ca>" (verified sender)
 *   NEXT_PUBLIC_APP_URL — e.g. "https://carpoolwork.ca" (for links; falls back to that)
 */

import type { MonthlyReport } from '@/lib/monthly-report';
import { IMPACT } from '@/lib/impact';

export type EmailResult = { ok: boolean; skipped?: boolean; error?: string; id?: string };

const FROM = process.env.EMAIL_FROM || 'CarpoolWork <no-reply@carpoolwork.ca>';

export function appBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || 'https://carpoolwork.ca').replace(/\/+$/, '');
}

export function emailConfigured(): boolean {
  return !!process.env.RESEND_API_KEY;
}

export async function sendEmail(opts: { to: string; subject: string; html: string; text?: string }): Promise<EmailResult> {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    console.log(`[email] skipped (no RESEND_API_KEY) — would send "${opts.subject}"`);
    return { ok: false, skipped: true };
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: FROM,
        to: [opts.to],
        subject: opts.subject,
        html: opts.html,
        text: opts.text || undefined,
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      console.error(`[email] send failed ${res.status}: ${detail}`);
      return { ok: false, error: `status_${res.status}` };
    }
    const data = await res.json().catch(() => ({}));
    return { ok: true, id: data?.id };
  } catch (e: any) {
    console.error('[email] send error', e?.message || e);
    return { ok: false, error: 'exception' };
  }
}

const BRAND = '#2577eb';

/** Escape user-controlled text before interpolating it into e-mail HTML. */
export function escapeHtml(input: string): string {
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const FOOTER: Record<'fr' | 'en', string> = {
  en: 'CarpoolWork — North American Technologies and AI Solutions Inc., 151 Alma Street, Oshawa, Ontario L1G 2C3, Canada. You received this email because you use CarpoolWork. Questions or unsubscribe: support@carpoolwork.ca',
  fr: 'CarpoolWork — North American Technologies and AI Solutions Inc., 151 Alma Street, Oshawa (Ontario) L1G 2C3, Canada. Vous recevez ce courriel car vous utilisez CarpoolWork. Questions ou désabonnement : support@carpoolwork.ca',
};

/** One line of plain text, safe for a subject (no line breaks or tabs). */
function oneLine(input: string): string {
  return String(input).replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

/** Wrap body content in a simple, email-client-safe branded template. */
export function brandedEmail(opts: { lang: 'fr' | 'en'; heading: string; bodyHtml: string; ctaText?: string; ctaUrl?: string }): string {
  const footer = FOOTER[opts.lang];
  const cta =
    opts.ctaText && opts.ctaUrl
      ? `<tr><td style="padding:8px 0 24px;">
           <a href="${opts.ctaUrl}" style="display:inline-block;background:${BRAND};color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 22px;border-radius:8px;">${opts.ctaText}</a>
         </td></tr>`
      : '';
  return `<!doctype html><html><body style="margin:0;background:#f4f6fb;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6fb;padding:24px 0;">
      <tr><td align="center">
        <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e6e9f0;border-radius:14px;padding:32px;">
          <tr><td style="font-size:20px;font-weight:800;color:${BRAND};padding-bottom:20px;">CarpoolWork</td></tr>
          <tr><td style="font-size:20px;font-weight:700;color:#1b1f27;padding-bottom:12px;">${opts.heading}</td></tr>
          <tr><td style="font-size:15px;line-height:1.55;color:#3b4150;padding-bottom:20px;">${opts.bodyHtml}</td></tr>
          ${cta}
          <tr><td style="border-top:1px solid #eef0f5;padding-top:16px;font-size:12px;color:#98a0af;">${footer}</td></tr>
        </table>
      </td></tr>
    </table></body></html>`;
}

// ---- Templates -------------------------------------------------------------

export function verificationEmail(lang: 'fr' | 'en', rawFirstName: string, url: string) {
  const firstName = escapeHtml(rawFirstName);
  if (lang === 'en') {
    return {
      subject: 'Confirm your CarpoolWork email',
      html: brandedEmail({
        lang, heading: `Hi ${firstName}, confirm your email`,
        bodyHtml: 'Confirm this email address to finish setting up your CarpoolWork account. This link expires in 48 hours.',
        ctaText: 'Confirm my email', ctaUrl: url,
      }),
      text: `Confirm your CarpoolWork email: ${url}`,
    };
  }
  return {
    subject: 'Confirmez votre courriel CarpoolWork',
    html: brandedEmail({
      lang, heading: `Bonjour ${firstName}, confirmez votre courriel`,
      bodyHtml: 'Confirmez cette adresse courriel pour terminer la configuration de votre compte CarpoolWork. Ce lien expire dans 48 heures.',
      ctaText: 'Confirmer mon courriel', ctaUrl: url,
    }),
    text: `Confirmez votre courriel CarpoolWork : ${url}`,
  };
}

export function inviteEmail(lang: 'fr' | 'en', rawCompanyName: string, url: string) {
  const companyName = escapeHtml(rawCompanyName);
  if (lang === 'en') {
    return {
      subject: `Join ${rawCompanyName} on CarpoolWork`,
      html: brandedEmail({
        lang, heading: `${companyName} invited you to carpool`,
        bodyHtml: `${companyName} uses CarpoolWork for commute carpooling. Accept the invitation to join and find colleagues near you.`,
        ctaText: 'Accept the invitation', ctaUrl: url,
      }),
      text: `Join ${rawCompanyName} on CarpoolWork: ${url}`,
    };
  }
  return {
    subject: `Rejoignez ${rawCompanyName} sur CarpoolWork`,
    html: brandedEmail({
      lang, heading: `${companyName} vous invite à covoiturer`,
      bodyHtml: `${companyName} utilise CarpoolWork pour le covoiturage domicile-travail. Acceptez l'invitation pour rejoindre et trouver des collègues près de chez vous.`,
      ctaText: 'Accepter l\'invitation', ctaUrl: url,
    }),
    text: `Rejoignez ${rawCompanyName} sur CarpoolWork : ${url}`,
  };
}

export function nudgeEmail(lang: 'fr' | 'en', rawFirstName: string, url: string) {
  const firstName = escapeHtml(rawFirstName);
  if (lang === 'en') {
    return {
      subject: 'Did you carpool this week?',
      html: brandedEmail({
        lang, heading: `${firstName}, a quick reminder`,
        bodyHtml: "You haven't logged a carpool in a while. Logging your trips counts toward your company's impact — and it only takes one click.",
        ctaText: 'Log a carpool', ctaUrl: url,
      }),
      text: `Log a carpool: ${url}`,
    };
  }
  return {
    subject: 'Avez-vous covoituré cette semaine?',
    html: brandedEmail({
      lang, heading: `${firstName}, petit rappel`,
      bodyHtml: "Vous n'avez pas déclaré de covoiturage depuis un moment. Déclarer vos trajets compte dans l'impact de votre entreprise — et ça ne prend qu'un clic.",
      ctaText: 'Déclarer un covoiturage', ctaUrl: url,
    }),
    text: `Déclarer un covoiturage : ${url}`,
  };
}

type EmailBlock = { lang: 'fr' | 'en'; heading: string; bodyHtml: string; ctaText: string; ctaUrl: string };

/**
 * The same message in both official languages in one email: the reader's
 * language first, then the other, separated by a rule. Footer in both.
 */
export function bilingualEmail(blocks: [EmailBlock, EmailBlock]): string {
  const follows = blocks[0].lang === 'fr' ? 'English follows' : 'Le français suit';
  const block = (b: EmailBlock) => `
          <tr><td lang="${b.lang}" style="font-size:19px;font-weight:700;color:#1b1f27;padding-bottom:10px;">${b.heading}</td></tr>
          <tr><td lang="${b.lang}" style="font-size:15px;line-height:1.55;color:#3b4150;padding-bottom:18px;">${b.bodyHtml}</td></tr>
          <tr><td style="padding:0 0 24px;">
            <a href="${b.ctaUrl}" style="display:inline-block;background:${BRAND};color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:11px 20px;border-radius:8px;">${b.ctaText}</a>
          </td></tr>`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0;background:#f4f6fb;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6fb;padding:24px 0;">
      <tr><td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e6e9f0;border-radius:14px;padding:28px;">
          <tr><td style="padding-bottom:18px;">
            <span style="font-size:20px;font-weight:800;color:${BRAND};">CarpoolWork</span>
            <span style="font-size:12px;color:#98a0af;padding-left:8px;">(${follows})</span>
          </td></tr>
          ${block(blocks[0])}
          <tr><td style="border-top:1px solid #eef0f5;padding-top:24px;"></td></tr>
          ${block(blocks[1])}
          <tr><td style="border-top:1px solid #eef0f5;padding-top:16px;font-size:12px;color:#98a0af;">
            ${FOOTER[blocks[0].lang]}<br><br>${FOOTER[blocks[1].lang]}
          </td></tr>
        </table>
      </td></tr>
    </table></body></html>`;
}

/**
 * Sent to a colleague invited into a carpool group (one-click invite or by
 * email). Bilingual, reader's preferred language first. Names come from user
 * input, so they are escaped in the HTML and flattened in the subject.
 */
export function groupInviteEmail(
  firstLang: 'fr' | 'en',
  raw: { inviter: string; group: string; company: string },
  urls: { fr: string; en: string },
) {
  const inviter = escapeHtml(raw.inviter);
  const group = escapeHtml(raw.group);
  const company = escapeHtml(raw.company);

  const fr: EmailBlock = {
    lang: 'fr',
    heading: `${inviter} vous invite dans son groupe de covoiturage`,
    bodyHtml: `${inviter}, votre collègue chez ${company}, vous invite à rejoindre le groupe «&nbsp;${group}&nbsp;» sur CarpoolWork. Les membres covoiturent vers le travail et alternent au volant. Ouvrez votre espace pour accepter ou refuser l'invitation.`,
    ctaText: "Voir l'invitation",
    ctaUrl: urls.fr,
  };
  const en: EmailBlock = {
    lang: 'en',
    heading: `${inviter} invited you to a carpool group`,
    bodyHtml: `${inviter}, your colleague at ${company}, invited you to join the “${group}” group on CarpoolWork. Members carpool to work and take turns driving. Open your space to accept or decline the invitation.`,
    ctaText: 'View the invitation',
    ctaUrl: urls.en,
  };

  const name = oneLine(raw.inviter);
  const subjects = { fr: `${name} vous invite à covoiturer`, en: `${name} invited you to carpool` };
  const texts = {
    fr: `${oneLine(raw.inviter)}, votre collègue chez ${oneLine(raw.company)}, vous invite à rejoindre le groupe «\u00a0${oneLine(raw.group)}\u00a0» sur CarpoolWork. Les membres covoiturent vers le travail et alternent au volant.\nAccepter ou refuser l'invitation : ${urls.fr}`,
    en: `${oneLine(raw.inviter)}, your colleague at ${oneLine(raw.company)}, invited you to join the "${oneLine(raw.group)}" group on CarpoolWork. Members carpool to work and take turns driving.\nAccept or decline the invitation: ${urls.en}`,
  };
  const order: ['fr', 'en'] | ['en', 'fr'] = firstLang === 'en' ? ['en', 'fr'] : ['fr', 'en'];

  return {
    subject: `${subjects[order[0]]} / ${subjects[order[1]]}`,
    html: bilingualEmail(firstLang === 'en' ? [en, fr] : [fr, en]),
    text: `${texts[order[0]]}\n\n---\n\n${texts[order[1]]}`,
  };
}

// ---- Monthly employer report ------------------------------------------------

/**
 * Monthly report sent to each employer admin on the 1st (see
 * /api/cron/monthly-report). Measured figures and estimates are kept visibly
 * apart, and every estimate states its assumptions.
 */
export function monthlyReportEmail(lang: 'fr' | 'en', r: MonthlyReport, dashboardUrl: string) {
  const loc = lang === 'en' ? 'en-CA' : 'fr-CA';
  const int = (n: number) => new Intl.NumberFormat(loc, { maximumFractionDigits: 0 }).format(Math.round(n));
  const dec1 = (n: number) => new Intl.NumberFormat(loc, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(n);
  const monthLabel = new Intl.DateTimeFormat(loc, { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(r.year, r.month - 1, 15)));
  const company = escapeHtml(r.companyName);

  const row = (label: string, value: string, estimate = false) =>
    `<tr>
       <td style="padding:9px 0;border-bottom:1px solid #eef0f5;color:#3b4150;">${label}${
         estimate ? ` <span style="color:#98a0af;font-size:13px;">${lang === 'en' ? '(estimate)' : '(estimation)'}</span>` : ''
       }</td>
       <td style="padding:9px 0;border-bottom:1px solid #eef0f5;text-align:right;font-weight:700;color:#1b1f27;white-space:nowrap;">${value}</td>
     </tr>`;
  const small = (html: string) => `<p style="font-size:13px;line-height:1.5;color:#6b7280;margin:14px 0 0;">${html}</p>`;

  const t = lang === 'en'
    ? {
        subject: `Your CarpoolWork report — ${monthLabel}`,
        heading: `${monthLabel} report — ${company}`,
        intro: `Here is how your employees carpooled in ${monthLabel}.`,
        none: `No carpool was logged in ${monthLabel}. ${r.enrolledMembers === 1 ? '1 employee is' : `${int(r.enrolledMembers)} employees are`} enrolled; a reminder to your teams can help them get started, and we are glad to help.`,
        participants: 'Active participants (at least one carpool)',
        enrolled: 'Members enrolled to date',
        carpools: 'Carpools logged',
        km: 'Kilometres shared',
        parking: 'Parking spaces freed',
        parkingUnit: 'space-days',
        co2: 'CO₂ avoided',
        method: `Participants, carpools and kilometres are measured from logged trips; active participants are the basis of your invoice. Parking and CO₂ are estimates: they assume 2.5 people per car, a ${int(r.avgCommuteKm * 2)} km round trip (your declared average), ${dec1(IMPACT.L_PER_100KM)} L/100 km, 2.31 kg of CO₂ per litre, and that each participant would otherwise have driven alone. A space-day is one parking space left empty for one working day. Do not use these estimates as-is in an emissions disclosure.`,
        auto: 'This report is sent automatically on the 1st of each month to your company’s CarpoolWork administrators.',
        cta: 'Open the dashboard',
      }
    : {
        subject: `Votre rapport CarpoolWork — ${monthLabel}`,
        heading: `Rapport de ${monthLabel} — ${company}`,
        intro: `Voici le bilan du covoiturage de vos employés en ${monthLabel}.`,
        none: `Aucun covoiturage n'a été enregistré en ${monthLabel}. ${r.enrolledMembers === 1 ? '1 employé est inscrit' : `${int(r.enrolledMembers)} employés sont inscrits`} ; un rappel auprès de vos équipes peut aider à démarrer, et nous pouvons vous y aider.`,
        participants: 'Participants actifs (au moins un covoiturage)',
        enrolled: 'Membres inscrits à ce jour',
        carpools: 'Covoiturages enregistrés',
        km: 'Kilomètres partagés',
        parking: 'Places de stationnement libérées',
        parkingUnit: 'places-jours',
        co2: 'CO₂ évité',
        method: `Participants, covoiturages et kilomètres sont mesurés à partir des trajets enregistrés ; les participants actifs sont la base de votre facture. Le stationnement et le CO₂ sont des estimations : elles supposent 2,5 personnes par voiture, un trajet de ${int(r.avgCommuteKm * 2)} km aller-retour (moyenne déclarée par votre entreprise), ${dec1(IMPACT.L_PER_100KM)} L/100 km, 2,31 kg de CO₂ par litre, et que chaque participant aurait sinon fait le trajet seul. Une place-jour correspond à une place inoccupée pendant une journée de travail. N'utilisez pas ces estimations telles quelles dans une déclaration d'émissions.`,
        auto: 'Ce rapport est envoyé automatiquement le 1er de chaque mois aux gestionnaires CarpoolWork de votre entreprise.',
        cta: 'Ouvrir le tableau de bord',
      };

  const active = r.carpools > 0;
  const table = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:15px;margin-top:14px;">
      ${row(t.participants, int(r.activeParticipants))}
      ${row(t.enrolled, int(r.enrolledMembers))}
      ${row(t.carpools, int(r.carpools))}
      ${row(t.km, `${int(r.kmShared)} km`)}
      ${row(t.parking, `${int(r.parkingSpaceDays)} ${t.parkingUnit}`, true)}
      ${row(t.co2, `${int(r.co2Kg)} kg`, true)}
    </table>`;

  const bodyHtml = active
    ? `<p style="margin:0;">${t.intro}</p>${table}${small(t.method)}${small(t.auto)}`
    : `<p style="margin:0;">${t.none}</p>${small(t.auto)}`;

  const sep = lang === 'en' ? ': ' : ' : '; // French typography: space before the colon
  const est = lang === 'en' ? 'estimate' : 'estimation';
  const textLines = active
    ? [
        t.intro, '',
        `${t.participants}${sep}${int(r.activeParticipants)}`,
        `${t.enrolled}${sep}${int(r.enrolledMembers)}`,
        `${t.carpools}${sep}${int(r.carpools)}`,
        `${t.km}${sep}${int(r.kmShared)} km`,
        `${t.parking} (${est})${sep}${int(r.parkingSpaceDays)} ${t.parkingUnit}`,
        `${t.co2} (${est})${sep}${int(r.co2Kg)} kg`,
        '', t.method, '', t.auto,
      ]
    : [t.none, '', t.auto];

  return {
    subject: t.subject,
    html: brandedEmail({ lang, heading: t.heading, bodyHtml, ctaText: t.cta, ctaUrl: dashboardUrl }),
    text: [...textLines, '', `${t.cta}${sep}${dashboardUrl}`].join('\n'),
  };
}
