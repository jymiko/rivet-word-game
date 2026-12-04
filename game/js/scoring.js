// Scoring engine, time bonus calculation, Spark Charge economy, and Workshop Contracts.

export function createContracts() {
  return [
    {
      id: 'double_3weld',
      title: 'Two 3+ welds in a row',
      reward: 25,
      done: false,
      progress: 0,
      target: 2,
    },
    {
      id: 'big_weld',
      title: 'Score 30+ on one weld',
      reward: 25,
      done: false,
      progress: 0,
      target: 30,
    },
    {
      id: 'relay_hunter',
      title: 'Trigger 2 Relay Pads',
      reward: 30,
      done: false,
      progress: 0,
      target: 2,
    },
    {
      id: 'branch_master',
      title: 'Branch or turn 90° twice',
      reward: 25,
      done: false,
      progress: 0,
      target: 2,
    },
  ];
}

export function evaluateWeldScore(word, overlapLen, relaysHit = []) {
  const base = word.length * overlapLen;
  let multiplier = 1;
  let flatBonus = 0;
  let timeBonus = Math.max(0, (overlapLen - 2) * 2);
  let sparkGain = overlapLen >= 3 ? 1 : 0;

  for (const relay of relaysHit) {
    if (relay.type.id === 'x2') multiplier *= 2;
    else if (relay.type.id === '+5s') timeBonus += 5;
    else if (relay.type.id === '+25') flatBonus += 25;
    else if (relay.type.id === '⚡') sparkGain += 1;
  }

  const total = base * multiplier + flatBonus;
  return { base, multiplier, flatBonus, total, timeBonus, sparkGain };
}

export function updateContracts(contracts, stats, moveInfo) {
  const newlyCompleted = [];

  for (const c of contracts) {
    if (c.done) continue;
    if (c.id === 'double_3weld') {
      c.progress = stats.streak3Plus;
      if (c.progress >= c.target) {
        c.done = true;
        newlyCompleted.push(c);
      }
    } else if (c.id === 'big_weld') {
      c.progress = Math.max(c.progress, moveInfo.total);
      if (c.progress >= c.target) {
        c.done = true;
        newlyCompleted.push(c);
      }
    } else if (c.id === 'relay_hunter') {
      c.progress = stats.relaysTriggered;
      if (c.progress >= c.target) {
        c.done = true;
        newlyCompleted.push(c);
      }
    } else if (c.id === 'branch_master') {
      c.progress = stats.turnsAndBranches;
      if (c.progress >= c.target) {
        c.done = true;
        newlyCompleted.push(c);
      }
    }
  }

  return newlyCompleted;
}
