import { describe, expect, it } from 'vitest';
import { resolveAddress, type ChatPerson } from './address';

const people: ChatPerson[] = [
  { team: 0, name: 'Aziz', ai: false },
  { team: 1, name: 'Ali', ai: false },
  { team: 2, name: 'Burgut', ai: true },
  { team: 3, name: "Bo'ron", ai: true },
];

describe('chat murojaati', () => {
  it("AI ismi (qo'shimcha, katta-kichik harf, @, apostrof) -> direct", () => {
    expect(resolveAddress('Burgutga aytaman: qochma', people, 0)).toEqual({ mode: 'direct', ais: [2], humans: [] });
    expect(resolveAddress('@burgut salom', people, 0).ais).toEqual([2]);
    expect(resolveAddress('bo‘ron, sen qayerdasan?', people, 0).ais).toEqual([3]);
    expect(resolveAddress('Burgut va Bo\'ron, ikkalang ham', people, 0).ais).toEqual([2, 3]);
  });

  it("faqat odam ismi -> private; hech kim -> all; o'z ismi hisobga olinmaydi", () => {
    expect(resolveAddress('Ali, chapdan boramiz', people, 0)).toEqual({ mode: 'private', ais: [], humans: [1] });
    expect(resolveAddress('salom hammaga', people, 0).mode).toBe('all');
    expect(resolveAddress('men Aziz', people, 0).mode).toBe('all');
    // so'z o'rtasidagi moslik hisoblanmaydi
    expect(resolveAddress('kalinin', people, 0).mode).toBe('all');
  });

  it("AI va odam birga -> direct (AI javob beradi)", () => {
    expect(resolveAddress('Ali, Burgutni birga uramiz', people, 0)).toEqual({ mode: 'direct', ais: [2], humans: [1] });
  });
});
