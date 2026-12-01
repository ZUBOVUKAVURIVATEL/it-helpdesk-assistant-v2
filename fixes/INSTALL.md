# Быстрая установка исправлений

## Автоматический способ (рекомендуется)

```bash
# 1. Перейди в корень проекта
cd /path/to/it-helpdesk-assistant

# 2. Установи новую зависимость
npm install express-rate-limit

# 3. Скопируй все исправленные файлы
cp fixes/server.js ./server.js
cp fixes/lib/db.js ./lib/db.js
cp fixes/public/admin.html ./public/admin.html
cp fixes/public/index.html ./public/index.html
cp fixes/package.json ./package.json

# 4. Перезапусти сервер
npm start
```

## Ручной способ

Если автоматический способ не работает:

### Шаг 1: Установи зависимость

```bash
npm install express-rate-limit
```

### Шаг 2: Обнови server.js

Открой `server.js` и добавь в начало (после импортов):

```js
import rateLimit from 'express-rate-limit';
```

Добавь кэш чанков (перед роутами):

```js
let chunksCache = null;
let cacheTime = 0;
const CACHE_TTL = 60_000;

function getChunks() {
  const now = Date.now();
  if (!chunksCache || now - cacheTime > CACHE_TTL) {
    chunksCache = allChunks();
    cacheTime = now;
  }
  return chunksCache;
}

function invalidateChunksCache() {
  chunksCache = null;
  cacheTime = 0;
}
```

Добавь rate limiter:

```js
const chatLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 10,
  message: { error: 'Слишком много запросов. Подождите минуту.' }
});
```

Примени к роуту чата:

```js
app.post('/api/chat', chatLimiter, async (req, res) => {
  // ... существующий код
});
```

Добавь валидацию в начало обработчика `/api/chat`:

```js
if (question.length > 1000) {
  return res.status(400).json({ error: 'Вопрос слишком длинный' });
}
if (!Array.isArray(history) || history.length > 20) {
  return res.status(400).json({ error: 'Некорректная история' });
}
```

Замени `allChunks()` на `getChunks()`:

```js
const chunks = getChunks(); // вместо allChunks()
```

Добавь таймаут в стриминг:

```js
const timeout = setTimeout(() => {
  if (!res.writableEnded) {
    res.write(`event: error\n ${JSON.stringify('Превышено время генерации')}\n\n`);
    res.end();
  }
}, 30_000);

try {
  await streamChat(messages, delta => stripper.push(delta));
  clearTimeout(timeout);
  // ...
} catch (e) {
  clearTimeout(timeout);
  // ...
}
```

Добавь инвалидацию кэша при изменении документов:

```js
app.post('/api/documents', (req, res) => {
  // ... существующий код
  invalidateChunksCache();
  res.json({ id, chunks: chunks.length });
});

app.delete('/api/documents/:id', (req, res) => {
  deleteDocument(Number(req.params.id));
  invalidateChunksCache();
  res.json({ ok: true });
});
```

### Шаг 3: Обнови lib/db.js

Замени функцию `listLogs`:

```js
export function listLogs(limit = 50, offset = 0) {
  return db.prepare('SELECT * FROM logs ORDER BY id DESC LIMIT ? OFFSET ?').all(limit, offset);
}
```

### Шаг 4: Обнови public/admin.html

Замени функцию `esc` на улучшенную версию:

```js
function esc(s){ 
  return String(s).replace(/[&<>"']/g, c => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[c])); 
}
```

Убедись, что все данные экранируются:

```js
// В функции load():
t.innerHTML = '<b>KB</b> ' + esc(s.title); // ← добавить esc()
```

Добавь пагинацию (см. полный файл `fixes/public/admin.html`).

### Шаг 5: Обнови public/index.html

Добавь localStorage для истории (см. полный файл `fixes/public/index.html`):

```js
let history = loadHistory();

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

Добавь счётчик символов и таймаут на клиенте.

### Шаг 6: Перезапусти сервер

```bash
npm start
```

## Проверка

После установки проверь:

1. **Rate limiting:** отправь 11 запросов подряд → 11-й вернёт ошибку 429
2. **XSS:** создай документ с заголовком `<script>alert(1)</script>` → в админке отобразится текст
3. **Валидация:** отправь вопрос длиной 1500 символов → получишь ошибку 400
4. **История:** обнови страницу → история чата сохранится

## Откат

Если что-то пошло не так, верни оригинальные файлы из git:

```bash
git checkout server.js lib/db.js public/admin.html public/index.html package.json
```
