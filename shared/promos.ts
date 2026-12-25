// Bonus usage a provider has announced for a while. The usage numbers a login reports say nothing
// about it, they only climb more slowly, so the dates come from the provider's own page.
export type Promo = {
  id: string
  tool: 'claude' | 'codex'
  // How many times further a plan goes while it runs.
  times: number
  from: number
  to: number
  plans: RegExp
  // A one time reset that comes with it and has to be claimed on the provider's page.
  claim?: { until: number }
  url: string
}

export const PROMOS: Promo[] = [
  {
    // 21 December 2026, 11am PT to 3 January 2027, 4pm PT. The reset runs out on 24 December at
    // 11:59pm PT. Both are for accounts from before 21 December, which a login does not tell.
    id: 'claude-holiday-2026', tool: 'claude', times: 2,
    from: Date.UTC(2026, 11, 21, 19), to: Date.UTC(2027, 0, 4, 0),
    plans: /\b(pro|max|ultra|team)\b/i,
    claim: { until: Date.UTC(2026, 11, 25, 7, 59) },
    url: 'https://support.claude.com/en/articles/19096155-holiday-2026-usage-promotion',
  },
]

export const promoFor = (tool: string, plan: string | undefined, now = Date.now()) =>
  PROMOS.find((p) => p.tool === tool && now >= p.from && now < p.to && !!plan && p.plans.test(plan))

// Where each provider shows and uses a free reset. Wolfpack never uses one itself: it is one
// time, cannot be taken back, and when to spend it is the person's call.
export const RESET_PAGE: Record<string, string> = {
  claude: 'https://claude.ai/settings/usage',
  codex: 'https://chatgpt.com/settings/usage',
}
