# Исправления для IT Helpdesk Assistant

Эта папка содержит исправленные версии файлов для повышения безопасности и стабильности проекта.

## Что исправлено

### 🔴 Критичные исправления

1. **XSS в admin.html** — все пользовательские данные теперь экранируются через `esc()`
2. **Валидация входных данных** — проверка длины вопроса (макс. 1000), размера истории (макс. 20), размера документов
3. **Rate limiting** — ограничение 10 запросов в минуту на `/api/chat`
4. **Обработка ошибок стриминга** — таймаут 30 секунд на генерацию ответа

### 🟡 Улучшения

5. **Кэширование чанков** — чанки загружаются из БД раз в минуту, а не на каждый запрос
6. **Пагинация журнала** — `/api/logs` теперь поддерживает `limit` и `offset`
7. **История чата в localStorage** — сохраняется между перезагрузками страницы
8. **Счётчик символов** — показывает длину вопроса и предупреждает при приближении к лимиту
9. **Кнопка очистки истории** — в футере сайдбара
10. **Toast-уведомления** — в админке вместо alert()

## Как применить

### 1. Установи новую зависимость

```bash
npm install express-rate-limit
```

### 2. Скопируй файлы

```bash
# Скопируй исправленные файлы в корень проекта
cp fixes/server.js ./server.js
cp fixes/lib/db.js ./lib/db.js
cp fixes/public/admin.html ./public/admin.html
cp fixes/public/index.html ./public/index.html
cp fixes/package.json ./package.json
```

**Или вручную:**
- `fixes/server.js` → `server.js`
- `fixes/lib/db.js` → `lib/db.js`
- `fixes/public/admin.html` → `public/admin.html`
- `fixes/public/index.html` → `public/index.html`
- `fixes/package.json` → `package.json`

### 3. Перезапусти сервер

```bash
npm start
```

## Детали исправлений

### server.js

**Валидация входных данных:**
```js
if (question.length > 1000) {
  return res.status(400).json({ error: 'Вопрос слишком длинный' });
}
if (history.length > 20) {
  return res.status(400).json({ error: 'История слишком длинная' });
}
```

**Rate limiting:**
```js
const chatLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 10,
  message: { error: 'Слишком много запросов' }
});
app.post('/api/chat', chatLimiter, async (req, res) => { /* ... */ });
```

**Кэширование чанков:**
```js
let chunksCache = null;
let cacheTime = 0;
const CACHE_TTL = 60_000; // 1 минута

function getChunks() {
  const now = Date.now();
  if (!chunksCache || now - cacheTime > CACHE_TTL) {
    chunksCache = allChunks();
    cacheTime = now;
  }
  return chunksCache;
}
```

**Таймаут генерации:**
```js
const timeout = setTimeout(() => {
  if (!res.writableEnded) {
    res.write(`event: error\n ${JSON.stringify('Превышено время генерации')}\n\n`);
    res.end();
  }
}, 30_000);
```

### lib/db.js

**Пагинация журнала:**
```js
export function listLogs(limit = 50, offset = 0) {
  return db.prepare('SELECT * FROM logs ORDER BY id DESC LIMIT ? OFFSET ?').all(limit, offset);
}
```

### public/admin.html

**XSS защита:**
```js
function esc(s){ 
  return String(s).replace(/[&<>"']/g, c => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[c])); 
}

// Все данные экранируются:
t.innerHTML = '<b>KB</b> ' + esc(s.title);
```

**Пагинация:**
- Добавлена навигация по страницам журнала
- По 50 записей на страницу

### public/index.html

**localStorage для истории:**
```js
function loadHistory() {
  try {
    const saved = localStorage.getItem('chat_history');
    if (saved) return JSON.parse(saved);
  } catch {}
  return [];
}

function saveHistory() {
  localStorage.setItem('chat_history', JSON.stringify(history.slice(-20)));
}
```

**Таймаут на клиенте:**
```js
const timeoutId = setTimeout(() => controller.abort(), 35_000);
```

**Счётчик символов:**
```js
function updateCharCount() {
  const len = inputEl.value.length;
  charCountEl.textContent = `${len}/1000`;
  charCountEl.classList.toggle('warn', len > 900);
}
```

## Что дальше (опционально)

Если хочешь улучшить проект ещё больше:

1. **Аутентификация для админки** — добавить JWT или HTTP Basic Auth
2. **Unit-тесты** — хотя бы на `chunkDocument()`, `normalizeToken()`, `searchChunks()`
3. **Экспорт/импорт базы знаний** — эндпоинты для переноса данных
4. **Фильтр нецензурной лексики** — для корпоративного инструмента
5. **TypeScript** — для типизации (если проект будет расти)

## Тестирование

После применения фиксов проверь:

1. **XSS:** создай документ с заголовком `<script>alert(1)</script>` — в админке должен отобразиться текст, а не выполниться скрипт
2. **Rate limiting:** отправь 11 запросов подряд — 11-й должен вернуть ошибку 429
3. **Валидация:** попробуй отправить вопрос длиной 1500 символов — получишь ошибку 400
4. **История:** обнови страницу — история чата должна сохраниться
5. **Пагинация:** если в журнале больше 50 записей — появятся кнопки навигации

## Контакты

Если возникнут вопросы по применению фиксов — создай issue в репозитории.
