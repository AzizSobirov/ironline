// Brauzersiz ishga tushirish: simulyatsiya DOM/Pixi'ga bog'liq emasligini ko'rsatadi.
import { World } from './world';

const w = World.create(12345);
const ids = w.units.filter((u) => u.team === 0).map((u) => u.id);
w.step([{ type: 'move', ids, x: 32 * 1000, y: 22 * 1000 }]);
for (let i = 0; i < 4000; i++) w.step([]);
console.log('tick', w.tick, 'hash', w.hash().toString(16), 'team0', w.teamAlive(0), 'team1', w.teamAlive(1));
