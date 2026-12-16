import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LAST_FREE_CLIP } from '../src/shared/clips';
import { BRAND } from '../src/shared/brand';
import {
  dictionaries,
  LOCALES,
  matchLocale,
  pickLocale,
  tLocale,
  type Locale,
  type MessageKey,
} from '../src/shared/i18n';
import { fillIndexHtml } from '../src/shared/html-locale';
import { micHelpKey, opponentMicOff, trackIsLive } from '../src/client/mic';

const root = path.resolve('src/shared/locales');

describe('translations', () => {
  const english = dictionaries.en;
  const keys = Object.keys(english) as MessageKey[];

  it('fails when a language is missing a key, has an extra key, or drops a placeholder', () => {
    const files = fs.readdirSync(root).filter((name) => name.endsWith('.json')).sort();
    expect(files).toEqual(LOCALES.map((locale) => `${locale}.json`).sort());
    for (const locale of LOCALES) {
      const dict = dictionaries[locale];
      expect(Object.keys(dict).sort(), locale).toEqual([...keys].sort());
      for (const key of keys) {
        const source = english[key];
        const value = dict[key];
        expect(value.trim(), `${locale} ${key}`).not.toBe('');
        const wanted = [...source.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
        const got = [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
        expect(got, `${locale} ${key}`).toEqual(wanted);
      }
    }
  });

  it('keeps the brand, the clip button, and the piece credit exact in English', () => {
    expect(english['toast.lastClip']).toBe(LAST_FREE_CLIP);
    expect(english['clip.label']).toBe('Clip it');
    expect(english['clip.freeOne']).toBe('Clip it · 1 free left');
    expect(english['clip.freeMany']).toBe('Clip it · {n} free left');
    expect(english['mic.turnOn']).toBe('Turn on your mic');
    expect(english['mic.oppOff']).toBe("Opponent's mic is off");
    expect(english['footer.pieces']).toBe(BRAND.pieceCredit);
    expect(english['footer.book']).toBe(BRAND.bookTitle);
    for (const locale of LOCALES) {
      expect(dictionaries[locale]['meta.title']).toContain('YapChess');
      expect(dictionaries[locale]['footer.tiktok']).toBe('@hoodchess');
      expect(dictionaries[locale]['footer.book']).toBe('How to Think Like a Chess Master');
    }
  });

  it('does not copy European Portuguese into Brazilian Portuguese', () => {
    expect(dictionaries['pt-PT']['lobby.find']).not.toBe(dictionaries['pt-BR']['lobby.find']);
    expect(dictionaries['pt-PT']['mic.turnOn']).not.toBe(dictionaries['pt-BR']['mic.turnOn']);
  });

  it('picks a language from the share link, then a saved choice, then the browser', () => {
    expect(matchLocale('pt')).toBe('pt-PT');
    expect(matchLocale('pt-PT')).toBe('pt-PT');
    expect(matchLocale('pt-BR')).toBe('pt-BR');
    expect(matchLocale('es-MX')).toBe('es');
    expect(matchLocale('ar-EG')).toBe('ar');
    expect(matchLocale('fr-CA')).toBe('fr');
    expect(matchLocale('zz')).toBeNull();
    expect(pickLocale({ override: 'pt', saved: 'de', languages: ['fr'] })).toBe('pt-PT');
    expect(pickLocale({ override: 'nope', saved: 'pt-BR', languages: ['es'] })).toBe('pt-BR');
    expect(pickLocale({ languages: ['fr-CA', 'en'] })).toBe('fr');
    expect(pickLocale({ languages: ['zz', 'ar'] })).toBe('ar');
    expect(pickLocale({ languages: ['zz'] })).toBe('en');
  });

  it('fills the server html for crawlers, including Arabic direction', () => {
    const html = '<html lang="__LANG__" dir="__DIR__"><title>__TITLE__</title>';
    expect(fillIndexHtml(html, 'pt-PT', 'https://yapchess.onrender.com')).toContain('lang="pt-PT"');
    expect(fillIndexHtml(html, 'pt-PT', '')).toContain('dir="ltr"');
    expect(fillIndexHtml(html, 'ar', '')).toContain('dir="rtl"');
    expect(fillIndexHtml(html, 'pt-PT', '')).toContain(tLocale('pt-PT', 'meta.title'));
  });

  it('treats a muted track as live and a missing one as off', () => {
    expect(trackIsLive(null)).toBe(false);
    expect(opponentMicOff('voice', true)).toBe(true);
    expect(opponentMicOff('voice', false)).toBe(false);
    expect(dictionaries.en['mic.gateTitle']).toBe('Turn on your mic to play');
    expect(dictionaries.en['mic.allow']).toBe('Allow');
    expect(dictionaries['pt-PT']['mic.gateTitle']).not.toBe(dictionaries['pt-BR']['mic.gateTitle']);
  });

  it('names the browser when the mic permission was denied', () => {
    expect(micHelpKey('Mozilla/5.0 Chrome/120.0')).toBe('mic.helpChrome');
    expect(micHelpKey('Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile Safari/537')).toBe('mic.helpChromeAndroid');
    expect(micHelpKey('Mozilla/5.0 Edg/120.0')).toBe('mic.helpEdge');
    expect(micHelpKey('Mozilla/5.0 Firefox/121.0')).toBe('mic.helpFirefox');
    expect(micHelpKey('Mozilla/5.0 Safari/17.0')).toBe('mic.helpSafari');
    expect(micHelpKey('Mozilla/5.0 (iPhone) CriOS/120.0 Safari/604')).toBe('mic.helpChromeIos');
    expect(micHelpKey('Mozilla/5.0 (iPhone) Safari/604')).toBe('mic.helpSafariIos');
    expect(micHelpKey('SomeBrowser')).toBe('mic.helpGeneric');
    const locales: Locale[] = [...LOCALES];
    for (const locale of locales) {
      expect(dictionaries[locale]['mic.helpChrome']).toContain('');
    }
  });
});
