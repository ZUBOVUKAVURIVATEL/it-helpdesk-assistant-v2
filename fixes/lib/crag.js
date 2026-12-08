// lib/crag.js — Corrective RAG
// Проверяет релевантность найденных чанков перед отправкой в LLM.
// Если чанки нерелевантны — не генерируем ответ, а честно говорим "не знаю".

import { streamChat, getModelName } from './llm.js';

/**
 * Оценивает релевантность чанков вопросу.
 * Возвращает { relevant: boolean, scores: [{chunkId, score, reason}] }
 * 
 * @param {string} question - вопрос пользователя
 * @param {Array} chunks - массив чанков из RAG
 * @param {Object} options - настройки
 * @returns {Promise<Object>} результат оценки
 */
export async function evaluateRelevance(question, chunks, options = {}) {
  const {
    threshold = 0.6, // минимальный порог релевантности
    model = getModelName(),
    baseUrl = process.env.LLM_BASE_URL || 'http://127.0.0.1:1234/v1'
  } = options;

  if (chunks.length === 0) {
    return { relevant: false, scores: [], reason: 'Нет чанков для оценки' };
  }

  // Формируем промпт для оценки релевантности
  const chunksText = chunks.map((c, i) => 
    `[Чанк ${i + 1}] (документ: "${c.title}")\n${c.text}\n`
  ).join('\n');

  const evalPrompt = `Ты — эксперт по оценке релевантности документов.

ВОПРОС ПОЛЬЗОВАТЕЛЯ:
${question}

НАЙДЕННЫЕ ФРАГМЕНТЫ БАЗЫ ЗНАНИЙ:
${chunksText}

ЗАДАЧА:
Оцени каждый фрагмент по шкале 0.0-1.0:
- 0.0-0.3: нерелевантно (не отвечает на вопрос)
- 0.4-0.6: частично релевантно (косвенно связано)
- 0.7-1.0: релевантно (прямо отвечает на вопрос)

Верни JSON в формате:
{
  "scores": [
    {"chunk_index": 0, "score": 0.8, "reason": "краткое объяснение"},
    ...
  ],
  "max_score": 0.8,
  "relevant": true
}

Где "relevant" = true, если max_score >= ${threshold}.
Отвечай ТОЛЬКО JSON, без пояснений.`;

  try {
    // Вызываем LLM для оценки
    const messages = [
      { role: 'system', content: 'Ты — эксперт по оценке релевантности. Отвечай только JSON.' },
      { role: 'user', content: evalPrompt }
    ];

    let response = '';
    await streamChat(messages, delta => { response += delta; }, { baseUrl, model });

    // Парсим JSON из ответа
    const jsonMatch = response.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      console.error('[CRAG] Не удалось распарсить JSON из ответа LLM');
      return { relevant: true, scores: [], reason: 'Ошибка парсинга, пропускаем проверку' };
    }

    const result = JSON.parse(jsonMatch[0]);
    
    // Проверяем, есть ли релевантные чанки
    const maxScore = result.max_score || Math.max(...(result.scores?.map(s => s.score) || [0]));
    const relevant = maxScore >= threshold;

    return {
      relevant,
      scores: result.scores || [],
      maxScore,
      reason: relevant ? 'Найдены релевантные фрагменты' : 'Нет релевантных фрагментов'
    };
  } catch (error) {
    console.error('[CRAG] Ошибка оценки релевантности:', error.message);
    // В случае ошибки — пропускаем проверку (лучше ответить, чем молчать)
    return { relevant: true, scores: [], reason: `Ошибка проверки: ${error.message}` };
  }
}

/**
 * Альтернативный метод: быстрая проверка через ключевые слова.
 * Не требует дополнительного LLM-вызова, но менее точна.
 * 
 * @param {string} question - вопрос пользователя
 * @param {Array} chunks - массив чанков
 * @param {number} threshold - минимальный порог (0.0-1.0)
 * @returns {Object} результат оценки
 */
export function quickRelevanceCheck(question, chunks, threshold = 0.3) {
  if (chunks.length === 0) {
    return { relevant: false, maxScore: 0, reason: 'Нет чанков' };
  }

  // Извлекаем ключевые слова из вопроса
  const questionWords = new Set(
    question.toLowerCase()
      .replace(/[^\wа-яё\s]/g, '')
      .split(/\s+/)
      .filter(w => w.length > 3)
  );

  if (questionWords.size === 0) {
    return { relevant: true, maxScore: 1.0, reason: 'Нет ключевых слов для проверки' };
  }

  // Считаем покрытие для каждого чанка
  const scores = chunks.map((chunk, index) => {
    const chunkWords = new Set(
      chunk.text.toLowerCase()
        .replace(/[^\wа-яё\s]/g, '')
        .split(/\s+/)
    );

    let matches = 0;
    for (const qw of questionWords) {
      if (chunkWords.has(qw)) matches++;
    }

    const score = matches / questionWords.size;
    return { chunk_index: index, score, title: chunk.title };
  });

  const maxScore = Math.max(...scores.map(s => s.score));
  const relevant = maxScore >= threshold;

  return {
    relevant,
    scores,
    maxScore,
    reason: relevant ? `Покрытие ключевых слов: ${(maxScore * 100).toFixed(0)}%` : 'Низкое покрытие ключевых слов'
  };
}

/**
 * Перегенерация запроса: если чанки нерелевантны, пробуем переформулировать вопрос.
 * 
 * @param {string} originalQuestion - исходный вопрос
 * @param {Object} options - настройки
 * @returns {Promise<string>} переформулированный вопрос
 */
export async function rewriteQuery(originalQuestion, options = {}) {
  const {
    model = getModelName(),
    baseUrl = process.env.LLM_BASE_URL || 'http://127.0.0.1:1234/v1'
  } = options;

  const rewritePrompt = `Переформулируй следующий вопрос пользователя для улучшения поиска в базе знаний IT-поддержки.
Сохрани смысл, но добавь синонимы и технические термины.

ИСХОДНЫЙ ВОПРОС:
${originalQuestion}

ПЕРЕФОРМУЛИРОВАННЫЙ ВОПРОС:`;

  try {
    const messages = [
      { role: 'system', content: 'Ты — эксперт по переформулированию запросов для поиска в технической документации.' },
      { role: 'user', content: rewritePrompt }
    ];

    let response = '';
    await streamChat(messages, delta => { response += delta; }, { baseUrl, model });

    return response.trim();
  } catch (error) {
    console.error('[CRAG] Ошибка переформулирования запроса:', error.message);
    return originalQuestion; // В случае ошибки — возвращаем исходный
  }
}
