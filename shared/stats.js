export function emptyStats() {
  return { hands: 0, vpip: 0, pfr: 0, wins: 0, wonAmount: 0 }
}

/** Snapshot for the client; rates are 0–1. */
export function statsView(stats) {
  const s = stats ?? emptyStats()
  const hands = s.hands || 0
  return {
    hands,
    vpip: hands ? s.vpip / hands : 0,
    pfr: hands ? s.pfr / hands : 0,
    wins: s.wins,
    wonAmount: s.wonAmount,
  }
}

/**
 * After a hand ends, update participation / win stats.
 * `voluntary` = put chips in beyond blinds; `raised` = made a bet/raise; `won` = chip delta this hand.
 */
export function noteHandResult(stats, { voluntary, raised, wonAmount }) {
  const s = stats ?? emptyStats()
  s.hands += 1
  if (voluntary) s.vpip += 1
  if (raised) s.pfr += 1
  if (wonAmount > 0) s.wins += 1
  s.wonAmount += wonAmount
  return s
}
