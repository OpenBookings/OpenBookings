import { BUSINESS_URL } from "@openbookings/site-config"
import { composeMail, Facts, getEmailClient, Para, sender, Small, type ActionMail } from "@openbookings/mailing"
import type { SecurityAlert, SignInLocation } from "@openbookings/auth/host"
import { describeDevice } from "@/lib/device"

const SECURITY_URL = `${BUSINESS_URL}/account/security`

const countryNames = new Intl.DisplayNames(["en"], { type: "region" })

function countryName(code: string): string {
  if (code === "T1") return "Tor network"
  try {
    return countryNames.of(code) ?? code
  } catch {
    return code
  }
}

/** "Amsterdam, Netherlands" — region only when there's no city to anchor it. */
export function describeLocation(location: SignInLocation | null): string | null {
  if (!location) return null
  const place = location.city ?? location.region
  const country = location.countryCode ? countryName(location.countryCode) : null
  return [place, country].filter(Boolean).join(", ") || null
}

/**
 * Local time at the sign-in location when Cloudflare gave us a timezone
 * (with its zone abbreviation, so it's never ambiguous), UTC otherwise.
 */
export function describeTime(at: Date, timezone: string | null): string {
  const format = (timeZone: string) =>
    new Intl.DateTimeFormat("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone,
      timeZoneName: "short",
    }).format(at)
  if (timezone) {
    try {
      return format(timezone)
    } catch {
      // Unknown zone name: fall through to UTC.
    }
  }
  return format("UTC")
}

/** Subject and body for one alert. Sends nothing, so it can be previewed and tested. */
export function renderSecurityAlert(alert: SecurityAlert, at: Date = new Date()): Promise<ActionMail> {
  const device = describeDevice(alert.userAgent)
  const location = describeLocation(alert.location)
  const time = describeTime(at, alert.location?.timezone ?? null)
  const ip = alert.ip ? `IP ${alert.ip}` : null

  const rows: [string, React.ReactNode][] = [
    ["Account", alert.userEmail],
    ["Device", device],
  ]
  if (location) {
    rows.push([
      "Location",
      <>
        {location}
        {ip && <br />}
        {ip}
      </>,
    ])
  } else if (alert.ip) rows.push(["IP address", alert.ip])
  rows.push(["Time", time])

  return composeMail({
    subject: location ? `New sign-in from ${device} in ${location}` : `New sign-in from ${device}`,
    preheader: [device, location].filter(Boolean).join(" · "),
    headline: "new-sign-in",
    facts: [
      <>
        <strong>{device}</strong>
        {location && <br />}
        {location}
        <br />
        {time}
      </>,
    ],
    button: { href: SECURITY_URL, label: "Check your account" },
    details: (
      <>
        <Facts rows={rows} />
        <Para>{"Don't recognise it? Sign that session out, then email us."}</Para>
        <Small>Sent to the account holder and every owner.</Small>
      </>
    ),
  })
}

/**
 * New-device notification (task 17): sent to every org owner, not just the
 * signing-in user — a compromised account holder shouldn't be the only one
 * who knows about a new device.
 */
export async function sendSecurityAlert(alert: SecurityAlert): Promise<void> {
  const recipients = new Set([alert.userEmail, ...alert.ownerEmails])
  const { subject, html } = await renderSecurityAlert(alert)

  await Promise.allSettled(
    [...recipients].map((to) =>
      getEmailClient().from(sender("security")).to(to).subject(subject).html(html).send()
    )
  )
}
