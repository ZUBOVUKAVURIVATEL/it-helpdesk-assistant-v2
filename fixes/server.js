// server.js — точка входа (ИСПРАВЛЕННАЯ ВЕРСИЯ)
// Исправления:
// - Валидация входных данных (длина вопроса, размер history)
// - Rate limiting для чата
// - Кэширование чанков
// - Обработка ошибок стриминга с таймаутом

import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import rateLimit from 'express-rate-limit';

// Простая загрузка .env без сторонних пакетов
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([\w]+)\s*=\s*(.+?)\s*$/);
    if (m && !line.trim().startsWith('#')) process.env[m[1]] = m[2];
  }
}

const { db, listDocuments, getDocument, insertDocument, deleteDocument,
        allChunks, logRequest, listLogs, logStats } =
  await import('./lib/db.js');
const { chunkDocument, searchChunks, buildSystemPrompt } =
  await import('./lib/rag.js');
const { streamChat, healthCheck, getModelName, createThinkStripper, getResourceUsage } =
  await import('./lib/llm.js');
const { evaluateRelevance, quickRelevanceCheck, rewriteQuery } =
  await import('./lib/crag.js');

// Децентрализация
const NODE_ID = process.env.NODE_ID || 'default';
const NODE_NAME = process.env.NODE_NAME || 'Узел по умолчанию';

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const TOP_K = Number(process.env.RAG_TOP_K || 4);
const CRAG_ENABLED = process.env.CRAP_ENABLED !== 'false'; // включено по умолчанию
const CRAG_THRESHOLD = Number(process.env.CRAP_THRESHOLD || 0.5); // порог релевантности
const CRAG_USE_LLM = process.env.CRAP_USE_LLM === 'true'; // использовать LLM для оценки (медленнее, но точнее)

// --- Кэш чанков (обновляется раз в минуту или при изменении БД) ---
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

// Инвалидация кэша при добавлении/удалении документа
function invalidateChunksCache() {
  chunksCache = null;
  cacheTime = 0;
}

// --- Rate limiting ---
const chatLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 минута
  max: 10, // 10 запросов в минуту
  message: { error: 'Слишком много запросов. Подождите минуту и попробуйте снова.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// ---------- Чат (SSE-стриминг) ----------
app.post('/api/chat', chatLimiter, async (req, res) => {
  const { question, history = [] } = req.body || {};
  
  // Валидация входных данных
  if (!question?.trim()) {
    return res.status(400).json({ error: 'Пустой вопрос' });
  }
  if (question.length > 1000) {
    return res.status(400).json({ error: 'Вопрос слишком длинный (максимум 1000 символов)' });
  }
  if (!Array.isArray(history)) {
    return res.status(400).json({ error: 'Некорректный формат истории' });
  }
  if (history.length > 20) {
    return res.status(400).json({ error: 'История слишком длинная (максимум 20 сообщений)' });
  }

  // 1. Retrieval: ищем релевантные фрагменты базы знаний
  const chunks = getChunks();
  let relevant = searchChunks(question, chunks, TOP_K);
  
  // 1.5 CRAG: проверка релевантности найденных чанков
  let cragInfo = null;
  if (CRAG_ENABLED && relevant.length > 0) {
    // Быстрая проверка (без LLM) или точная (с LLM)
    const relevanceResult = CRAG_USE_LLM
      ? await evaluateRelevance(question, relevant, { threshold: CRAG_THRESHOLD })
      : quickRelevanceCheck(question, relevant, CRAG_THRESHOLD);
    
    cragInfo = {
      initialCheck: relevanceResult,
      rewritten: false,
      finalRelevant: relevanceResult.relevant
    };
    
    // Если нерелевантны — пробуем переформулировать запрос
    if (!relevanceResult.relevant) {
      const rewrittenQuestion = await rewriteQuery(question);
      if (rewrittenQuestion !== question) {
        const rewrittenChunks = searchChunks(rewrittenQuestion, chunks, TOP_K);
        const rewrittenRelevance = CRAG_USE_LLM
          ? await evaluateRelevance(rewrittenQuestion, rewrittenChunks, { threshold: CRAG_THRESHOLD })
          : quickRelevanceCheck(rewrittenQuestion, rewrittenChunks, CRAG_THRESHOLD);
        
        cragInfo.rewritten = true;
        cragInfo.rewrittenQuestion = rewrittenQuestion;
        cragInfo.rewrittenCheck = rewrittenRelevance;
        cragInfo.finalRelevant = rewrittenRelevance.relevant;
        
        // Если переформулировка помогла — используем новые чанки
        if (rewrittenRelevance.relevant) {
          relevant = rewrittenChunks;
        }
      }
    }
    
    // Если всё равно нерелевантны — честный отказ
    if (!cragInfo.finalRelevant) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      
      const refusal = 'К сожалению, в базе знаний нет информации по вашему вопросу. Рекомендую создать заявку в IT-отдел по внутреннему номеру 1024 или написать на helpdesk@company.local — специалист поможет разобраться.';
      
      res.write(`event: sources\n ${JSON.stringify([])}\n\n`);
      res.write(`event: token\n ${JSON.stringify(refusal)}\n\n`);
      res.write(`event: done\n ${JSON.stringify({ 
        latency_ms: Date.now() - t0,
        crag: cragInfo,
        refused: true
      })}\n\n`);
      
      logRequest({ 
        question, 
        answer: refusal, 
        sources: [], 
        latency_ms: Date.now() - t0, 
        model: getModelName(),
        crag: cragInfo
      });
      
      res.end();
      return;
    }
  }
  
  const systemPrompt = buildSystemPrompt(relevant);

  // 2. Собираем сообщения: система + короткая история + вопрос
  const messages = [
    { role: 'system', content: systemPrompt },
    ...history.slice(-6), // последние 3 пары реплик
    { role: 'user', content: question }
  ];

  // 3. SSE-ответ клиенту
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const sources = [];
  for (const c of relevant) {
    if (!sources.some(s => s.title === c.title)) {
      sources.push({ title: c.title, category: c.category, score: Number(c.score.toFixed(2)) });
    }
  }
  res.write(`event: sources\n ${JSON.stringify(sources)}\n\n`);

  const t0 = Date.now();
  let answer = ''; // чистый ответ без <think>-блоков
  const stripper = createThinkStripper(text => {
    answer += text;
    res.write(`event: token\n ${JSON.stringify(text)}\n\n`);
  });

  // Таймаут генерации (30 секунд)
  const timeout = setTimeout(() => {
    if (!res.writableEnded) {
      res.write(`event: error\n ${JSON.stringify('Превышено время генерации ответа')}\n\n`);
      res.end();
    }
  }, 30_000);

  try {
    await streamChat(messages, delta => stripper.push(delta));
    stripper.flush();
    clearTimeout(timeout);
    const latency = Date.now() - t0;
    logRequest({ 
      question, 
      answer, 
      sources, 
      latency_ms: latency, 
      model: getModelName(),
      crag: cragInfo
    });
    res.write(`event: done\n ${JSON.stringify({ 
      latency_ms: latency,
      crag: cragInfo
    })}\n\n`);
  } catch (e) {
    clearTimeout(timeout);
    logRequest({ question, answer: answer ? answer + ` [ОШИБКА] ${e.message}` : `[ОШИБКА] ${e.message}`,
                 sources, latency_ms: Date.now() - t0, model: getModelName() });
    if (!res.writableEnded) {
      res.write(`event: error\n ${JSON.stringify(e.message)}\n\n`);
      res.end();
    }
  }
});

// ---------- База знаний ----------
app.get('/api/documents', (req, res) => res.json(listDocuments()));

app.get('/api/documents/:id', (req, res) => {
  const doc = getDocument(Number(req.params.id));
  if (!doc) return res.status(404).json({ error: 'Документ не найден' });
  res.json(doc);
});

app.post('/api/documents', (req, res) => {
  const { title, category = 'Общее', content } = req.body || {};
  if (!title?.trim() || !content?.trim()) {
    return res.status(400).json({ error: 'Нужны заголовок и текст документа' });
  }
  if (title.length > 200) {
    return res.status(400).json({ error: 'Заголовок слишком длинный (максимум 200 символов)' });
  }
  if (content.length > 100_000) {
    return res.status(400).json({ error: 'Документ слишком большой (максимум 100 000 символов)' });
  }
  const chunks = chunkDocument(content);
  const id = insertDocument(title.trim(), category.trim(), content, chunks);
  invalidateChunksCache(); // инвалидируем кэш
  res.json({ id, chunks: chunks.length });
});

app.delete('/api/documents/:id', (req, res) => {
  deleteDocument(Number(req.params.id));
  invalidateChunksCache(); // инвалидируем кэш
  res.json({ ok: true });
});

// ---------- Журнал и статус ----------
app.get('/api/logs', (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 50, 200);
  const offset = Number(req.query.offset) || 0;
  res.json(listLogs(limit, offset));
});

app.get('/api/stats', (req, res) => res.json(logStats()));

app.get('/api/health', async (req, res) => {
  const llm = await healthCheck();
  res.json({
    server: 'ok',
    model: getModelName(),
    llm,
    documents: listDocuments().length,
    node_id: NODE_ID,
    node_name: NODE_NAME
  });
});

// --- Децентрализация ---

// Информация об узле (для мониторинга)
app.get('/api/node-info', (req, res) => {
  res.json({
    node_id: NODE_ID,
    node_name: NODE_NAME,
    documents: listDocuments().length,
    local_documents: listDocuments().filter(d => !d.synced_from_central).length,
    synced_documents: listDocuments().filter(d => d.synced_from_central).length
  });
});

// Мониторинг ресурсов (CPU, RAM, NPU)
app.get('/api/resources', async (req, res) => {
  const resources = await getResourceUsage();
  res.json(resources);
});

// Общие документы (для центрального сервера — другие узлы могут синхронизировать)
app.get('/api/shared-documents', (req, res) => {
  // Возвращаем только документы, помеченные как "общие" (не synced_from_central)
  const docs = listDocuments()
    .filter(d => !d.synced_from_central)
    .map(d => ({
      id: d.id,
      title: d.title,
      category: d.category,
      content: d.content,
      updated_at: d.created_at
    }));
  res.json(docs);
});

const PORT = Number(process.env.PORT || 3000);
app.listen(PORT, () => {
  console.log(`\n  Ассистент IT-поддержки запущен: http://localhost:${PORT}`);
  console.log(`  Админ-панель базы знаний:      http://localhost:${PORT}/admin.html`);
  console.log(`  LLM-сервер: ${process.env.LLM_BASE_URL || 'http://127.0.0.1:1234/v1'} (${getModelName()})\n`);
});
