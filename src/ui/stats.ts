// O'yin statistikasi — faqat SimEvent'lar va dunyo holatidan yig'iladi.
import type { SimEvent, WorldView } from '../sim/types';
import { TICKS_PER_SEC } from './ctx';

export class Stats {
  produced = 0; // ishlab chiqarilgan birliklar
  unitsLost = 0;
  kills = 0; // yo'q qilingan dushman ob'ektlari
  buildingsBuilt = 0;
  buildingsLost = 0;
  earned = 0; // daromaddan olingan kredit

  constructor(private team: number) {}

  onEvents(world: WorldView, events: readonly SimEvent[]): void {
    for (const ev of events) {
      switch (ev.type) {
        case 'produced':
          if (ev.team === this.team) this.produced++;
          break;
        case 'built':
          if (ev.team === this.team) this.buildingsBuilt++;
          break;
        case 'death':
          if (ev.team === this.team) {
            if (ev.building) this.buildingsLost++;
            else this.unitsLost++;
          } else if (world.isEnemy(this.team, ev.team)) this.kills++;
          break;
      }
    }
  }

  /** Har tikdan keyin: daromadni yig'ish. */
  onTick(world: WorldView): void {
    this.earned += world.incomeOf(this.team) / TICKS_PER_SEC;
  }
}
