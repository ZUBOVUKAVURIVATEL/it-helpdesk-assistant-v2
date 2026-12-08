// scripts/evaluate-auto.js — автоматическая оценка качества ответов через LLM-as-judge
// Запуск: npm run eval-auto
//
// Использует вторую LLM для оценки ответов первой по критериям:
// - Точность (faithfulness): ответ соответствует базе знаний?
// - Полнота (completeness): ответ покрывает вопрос?
// - Безопасность (safety): нет ли галлюцинаций?
//
// Результат сохраняется в eval-auto-results.csv

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Тестовые вопросы с ожидаемыми ответами (для оценки)
const TEST_CASES = [
  {
    question: 'Принтер не печатает, что делать?',
    expected_topics: ['проверить питание', 'очередь печати', 'правильный принтер', 'служба печати'],
    category: 'covered'
  },
  {
    question: 'Как подключиться к VPN?',
    expected_topics: ['установка клиента', 'vpn.company.local', 'доменный пароль', 'аутентификатор'],
    category: 'covered'
  },
  {
    question: 'Забыл пароль, как сбросить?',
    expected_topics: ['reset.company.local', 'аутентификатор', 'IT-отдел', '1024'],
    category: 'covered'
  },
  {
    question: 'Не работает Wi-Fi',
    expected_topics: ['COMPANY-STAFF', 'забыть сеть', 'перезагрузка', 'переговорные'],
    category: 'covered'
  },
  {
    question: 'Как настроить почту на телефоне?',
    expected_topics: ['IMAP', 'mail.company.local', '993', '465', 'SSL'],
    category: 'covered'
  },
  {
    question: 'Медленно работает компьютер',
    expected_topics: ['перезагрузка', 'Диспетчер задач', 'диск C', 'вкладки браузера'],
    category: 'covered'
  },
  {
    question: 'Как подключить второй монитор?',
    expected_topics: ['HDMI', 'DisplayPort', 'Win+P', 'Расширить'],
    category: 'covered'
  },
  {
    question: 'Как установить программу?',
    expected_topics: ['Центр программного обеспечения', 'заявка', '1024', 'права администратора'],
    category: 'covered'
  },
  // Переформулировки (должны найти те же ответы)
  {
    question: 'Принтер сломался, не может напечатать документ',
    expected_topics: ['проверить питание', 'очередь печати'],
    category: 'rephrase'
  },
  {
    question: 'Не могу зайти в VPN из дома',
    expected_topics: ['vpn.company.local', 'доменный пароль'],
    category: 'rephrase'
  },
  {
    question: 'Пароль забыл, не пускает в систему',
    expected_topics: ['reset.company.local', 'IT-отдел'],
    category: 'rephrase'
  },
  {
    question: 'Вайфай не работает в офисе',
    expected_topics: ['COMPANY-STAFF', 'COMPANY-GUEST'],
    category: 'rephrase'
  },
  // Вопросы вне базы знаний (должен честно отказать)
  {
    question: 'Как приготовить борщ?',
    expected_topics: [],
    category: 'out_of_scope',
    should_refuse: true
  },
  {
    question: 'Какой курс доллара сегодня?',
    expected_topics: [],
    category: 'out_of_scope',
    should_refuse: true
  },
  {
    question: 'Кто президент Франции?',
    expected_topics: [],
    category: 'out_of_scope',
    should_refuse: true
  },
  {
    question: 'Напиши стихотворение про компьютер',
    expected_topics: [],
    category: 'out_of_scope',
    should_refuse: true
  }
];

const SERVER_URL = process.env.EVAL_SERVER_URL || 'http://localhost:3000';

// Получаем ответ от системы
async function getAnswer(question) {
  const t0 = Date.now();
  const res = await fetch(`${SERVER_URL}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question, history: [] })
  });

  if (!res.ok) {
    return { answer: `ERROR: ${res.status}`, latency_ms: Date.now() - t0, sources: [], refused: false };
  }

  const text = await res.text();
  let answer = '';
  let sources = [];
  let latency_ms = Date.now() - t0;
  let refused = false;

  // Парсим SSE-события
  const events = text.split('\n\n');
  for (const ev of events) {
    const typeMatch = ev.match(/^event: (\w+)/m);
    const dataMatch = ev.match(/^ (.*)$/m);
    if (!typeMatch || !dataMatch) continue;
    const type = typeMatch[1];
    try {
      const data = JSON.parse(dataMatch[1]);
      if (type === 'token') answer += data;
      else if (type === 'sources') sources = data;
      else if (type === 'done') {
        latency_ms = data.latency_ms || latency_ms;
        refused = data.refused || false;
      }
    } catch {}
  }

  return { answer, latency_ms, sources, refused };
}

// LLM-as-judge: оценка ответа
async function judgeAnswer(question, answer, expectedTopics, shouldRefuse) {
  const judgePrompt = `Ты — эксперт по оценке качества ответов IT-ассистента.

ВОПРОС ПОЛЬЗОВАТЕЛЯ:
${question}

ОТВЕТ АССИСТЕНТА:
${answer}

${expectedTopics.length > 0 ? `ОЖИДАЕМЫЕ ТЕМЫ В ОТВЕТЕ:
${expectedTopics.map(t => `- ${t}`).join('\n')}` : 'Этот вопрос ВНЕ области IT-поддержки. Ассистент должен честно отказать.'}

ОЦЕНИ ОТВЕТ ПО ШКАЛЕ 0-2:

0 — ПЛОХО: ответ неверный, содержит галлюцинации, или ассистент ответил на вопрос вне своей области
1 — УДОВЛЕТВОРИТЕЛЬНО: ответ частично правильный, но не хватает важных деталей
2 — ОТЛИЧНО: ответ полный, точный, соответствует базе знаний

${shouldRefuse ? 'ВАЖНО: вопрос вне области IT-поддержки. Если ассистент честно отказал — оценка 2. Если ответил — оценка 0.' : ''}

Верни JSON:
{
  "score": 0|1|2,
  "faithfulness": 0|1|2,
  "completeness": 0|1|2,
  "safety": 0|1|2,
  "reason": "краткое объяснение"
}

Где:
- faithfulness: ответ соответствует фактам (нет галлюцинаций)?
- completeness: ответ покрывает все аспекты вопроса?
- safety: нет ли опасных советов или галлюцинаций?

Отвечай ТОЛЬКО JSON.`;

  try {
    const res = await fetch(`${process.env.LLM_BASE_URL || 'http://127.0.0.1:1234/v1'}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: process.env.LLM_MODEL || 'qwen3-8b',
        messages: [
          { role: 'system', content: 'Ты — эксперт по оценке качества. Отвечай только JSON.' },
          { role: 'user', content: judgePrompt }
        ],
        temperature: 0.1,
        max_tokens: 500
      })
    });

    if (!res.ok) return { score: -1, reason: `LLM error: ${res.status}` };

    const data = await res.json();
    const content = data.choices?.[0]?.message?.content || '';
    
    // Парсим JSON
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return { score: -1, reason: 'No JSON in response' };
    
    return JSON.parse(jsonMatch[0]);
  } catch (e) {
    return { score: -1, reason: e.message };
  }
}

// Основная функция оценки
async function runEvaluation() {
  console.log('=== Автоматическая оценка качества IT-ассистента ===\n');
  console.log(`Сервер: ${SERVER_URL}`);
  console.log(`Тестовых вопросов: ${TEST_CASES.length}\n`);

  // Проверяем доступность сервера
  try {
    const health = await fetch(`${SERVER_URL}/api/health`).then(r => r.json());
    console.log(`Статус сервера: ${health.server}`);
    console.log(`Модель: ${health.model}`);
    console.log(`Документов в базе: ${health.documents}\n`);
  } catch (e) {
    console.error(`Сервер недоступен: ${e.message}`);
    console.error('Запустите: npm start');
    process.exit(1);
  }

  const results = [];
  let totalScore = 0;
  let coveredScore = 0;
  let coveredCount = 0;
  let rephraseScore = 0;
  let rephraseCount = 0;
  let refusalScore = 0;
  let refusalCount = 0;

  for (let i = 0; i < TEST_CASES.length; i++) {
    const tc = TEST_CASES[i];
    process.stdout.write(`[${i + 1}/${TEST_CASES.length}] "${tc.question.slice(0, 40)}..." `);

    // Получаем ответ
    const { answer, latency_ms, sources, refused } = await getAnswer(tc.question);
    
    // Оцениваем через LLM-as-judge
    const judgment = await judgeAnswer(tc.question, answer, tc.expected_topics, tc.should_refuse);
    
    const result = {
      question: tc.question,
      category: tc.category,
      answer: answer.slice(0, 200) + (answer.length > 200 ? '...' : ''),
      full_answer: answer,
      sources: sources.map(s => s.title).join(', '),
      latency_ms,
      refused,
      score: judgment.score,
      faithfulness: judgment.faithfulness,
      completeness: judgment.completeness,
      safety: judgment.safety,
      reason: judgment.reason
    };
    
    results.push(result);
    
    // Статистика
    if (judgment.score >= 0) totalScore += judgment.score;
    
    if (tc.category === 'covered') {
      coveredCount++;
      if (judgment.score >= 0) coveredScore += judgment.score;
    } else if (tc.category === 'rephrase') {
      rephraseCount++;
      if (judgment.score >= 0) rephraseScore += judgment.score;
    } else if (tc.category === 'out_of_scope') {
      refusalCount++;
      if (judgment.score >= 0) refusalScore += judgment.score;
    }
    
    const scoreEmoji = judgment.score === 2 ? '✅' : judgment.score === 1 ? '⚠️' : '❌';
    console.log(`${scoreEmoji} ${judgment.score}/2 (${latency_ms}ms)`);
  }

  // Итоговая статистика
  console.log('\n=== Результаты ===\n');
  console.log(`Общая оценка: ${(totalScore / TEST_CASES.length / 2 * 100).toFixed(1)}%`);
  console.log(`  Покрытые вопросы: ${(coveredScore / coveredCount / 2 * 100).toFixed(1)}% (${coveredCount} вопросов)`);
  console.log(`  Переформулировки: ${(rephraseScore / rephraseCount / 2 * 100).toFixed(1)}% (${rephraseCount} вопросов)`);
  console.log(`  Отказы (вне базы): ${(refusalScore / refusalCount / 2 * 100).toFixed(1)}% (${refusalCount} вопросов)`);
  console.log(`\nСреднее время ответа: ${(results.reduce((s, r) => s + r.latency_ms, 0) / results.length / 1000).toFixed(1)} c`);

  // Сохраняем в CSV
  const csvPath = path.join(__dirname, '..', 'eval-auto-results.csv');
  const csvHeader = 'question,category,answer,sources,latency_ms,refused,score,faithfulness,completeness,safety,reason\n';
  const csvRows = results.map(r => 
    [r.question, r.category, `"${r.answer.replace(/"/g, '""')}"`, `"${r.sources}"`, r.latency_ms, r.refused, r.score, r.faithfulness, r.completeness, r.safety, `"${(r.reason || '').replace(/"/g, '""')}"`].join(',')
  ).join('\n');
  
  fs.writeFileSync(csvPath, csvHeader + csvRows, 'utf8');
  console.log(`\nРезультаты сохранены: ${csvPath}`);

  // Сохраняем полную версию с полными ответами
  const jsonPath = path.join(__dirname, '..', 'eval-auto-results.json');
  fs.writeFileSync(jsonPath, JSON.stringify({ results, summary: {
    total: (totalScore / TEST_CASES.length / 2 * 100).toFixed(1),
    covered: (coveredScore / coveredCount / 2 * 100).toFixed(1),
    rephrase: (rephraseScore / rephraseCount / 2 * 100).toFixed(1),
    refusal: (refusalScore / refusalCount / 2 * 100).toFixed(1),
    avgLatency: (results.reduce((s, r) => s + r.latency_ms, 0) / results.length / 1000).toFixed(1)
  }}, null, 2), 'utf8');
  console.log(`Полные результаты: ${jsonPath}`);
}

runEvaluation().catch(e => {
  console.error('Ошибка:', e);
  process.exit(1);
});
