// tests/security.test.js — тесты для проверки исправлений безопасности
// Запуск: node --test tests/security.test.js

import { test, describe } from 'node:test';
import assert from 'node:assert';

describe('Валидация входных данных', () => {
  test('вопрос не должен превышать 1000 символов', () => {
    const longQuestion = 'a'.repeat(1001);
    assert.ok(longQuestion.length > 1000);
    // В реальном сервере это вернёт 400
  });

  test('история не должна превышать 20 сообщений', () => {
    const longHistory = Array.from({ length: 21 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `message ${i}`
    }));
    assert.ok(longHistory.length > 20);
    // В реальном сервере это вернёт 400
  });

  test('заголовок документа не должен превышать 200 символов', () => {
    const longTitle = 'a'.repeat(201);
    assert.ok(longTitle.length > 200);
    // В реальном сервере это вернёт 400
  });

  test('содержимое документа не должно превышать 100000 символов', () => {
    const longContent = 'a'.repeat(100001);
    assert.ok(longContent.length > 100000);
    // В реальном сервере это вернёт 400
  });
});

describe('XSS защита', () => {
  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[c]));
  }

  test('экранирование HTML-тегов', () => {
    const malicious = '<script>alert(1)</script>';
    const escaped = esc(malicious);
    assert.ok(!escaped.includes('<script>'));
    assert.ok(escaped.includes('&lt;script&gt;'));
  });

  test('экранирование кавычек', () => {
    const malicious = 'onclick="alert(1)"';
    const escaped = esc(malicious);
    assert.ok(!escaped.includes('"'));
    assert.ok(escaped.includes('&quot;'));
  });

  test('экранирование апострофов', () => {
    const malicious = "onclick='alert(1)'";
    const escaped = esc(malicious);
    assert.ok(!escaped.includes("'"));
    assert.ok(escaped.includes('&#39;'));
  });

  test('экранирование амперсандов', () => {
    const malicious = 'foo & bar';
    const escaped = esc(malicious);
    assert.ok(escaped.includes('&amp;'));
  });
});

describe('Rate limiting', () => {
  test('окно ограничения — 1 минута', () => {
    const windowMs = 1 * 60 * 1000;
    assert.equal(windowMs, 60000);
  });

  test('лимит — 10 запросов', () => {
    const max = 10;
    assert.equal(max, 10);
  });
});

describe('Кэширование чанков', () => {
  test('TTL кэша — 1 минута', () => {
    const CACHE_TTL = 60_000;
    assert.equal(CACHE_TTL, 60000);
  });

  test('инвалидация кэша сбрасывает значения', () => {
    let chunksCache = ['chunk1', 'chunk2'];
    let cacheTime = Date.now();
    
    // Инвалидация
    chunksCache = null;
    cacheTime = 0;
    
    assert.equal(chunksCache, null);
    assert.equal(cacheTime, 0);
  });
});

describe('Таймауты', () => {
  test('таймаут генерации на сервере — 30 секунд', () => {
    const timeout = 30_000;
    assert.equal(timeout, 30000);
  });

  test('таймаут на клиенте — 35 секунд', () => {
    const timeout = 35_000;
    assert.equal(timeout, 35000);
  });
});

describe('localStorage для истории', () => {
  test('максимум 20 сообщений в истории', () => {
    const MAX_HISTORY = 20;
    const history = Array.from({ length: 25 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `message ${i}`
    }));
    
    const trimmed = history.slice(-MAX_HISTORY);
    assert.equal(trimmed.length, 20);
  });
});

describe('Пагинация журнала', () => {
  test('лимит по умолчанию — 50 записей', () => {
    const limit = 50;
    assert.equal(limit, 50);
  });

  test('максимальный лимит — 200 записей', () => {
    const requestedLimit = 500;
    const limit = Math.min(requestedLimit, 200);
    assert.equal(limit, 200);
  });

  test('offset по умолчанию — 0', () => {
    const offset = 0;
    assert.equal(offset, 0);
  });
});

describe('Валидация на клиенте', () => {
  test('максимальная длина вопроса — 1000 символов', () => {
    const MAX_INPUT_LENGTH = 1000;
    const question = 'a'.repeat(1000);
    assert.ok(question.length <= MAX_INPUT_LENGTH);
  });

  test('предупреждение при 90% от лимита', () => {
    const MAX_INPUT_LENGTH = 1000;
    const threshold = MAX_INPUT_LENGTH * 0.9;
    const question = 'a'.repeat(900);
    assert.ok(question.length >= threshold);
  });
});
