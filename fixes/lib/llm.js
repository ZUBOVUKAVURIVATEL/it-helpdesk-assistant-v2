// lib/llm.js — клиент для LLM-сервера (поддержка Ollama, llama.cpp, LM Studio)
// Поддерживает CPU/NPU инференс на AMD Ryzen AI Max+ 395

const BACKEND = process.env.LLM_BACKEND || 'ollama'; // ollama, llama-cpp, lm-studio
const BASE_URL = process.env.LLM_BASE_URL || 'http://127.0.0.1:11434/v1';
const MODEL = process.env.LLM_MODEL || 'qwen2.5:72b';
const TEMPERATURE = Number(process.env.LLM_TEMPERATURE || 0.3);

export function getModelName() {
  return MODEL;
}

export function getBackend() {
  return BACKEND;
}

// Потоковый фильтр блоков <think>...</think> (рассуждения Qwen)
export function createThinkStripper(onText) {
  const OPEN = '<think>', CLOSE = '</think>';
  let buf = '', inThink = false, started = false;

  function emit(text) {
    if (!started) {
      text = text.replace(/^\s+/, '');
      if (!text) return;
      started = true;
    }
    onText(text);
  }

  function process(final) {
    while (true) {
      if (inThink) {
        const i = buf.indexOf(CLOSE);
        if (i === -1) {
          buf = final ? '' : buf.slice(-(CLOSE.length - 1));
          return;
        }
        buf = buf.slice(i + CLOSE.length);
        inThink = false;
      } else {
        const i = buf.indexOf(OPEN);
        if (i !== -1) {
          if (i > 0) emit(buf.slice(0, i));
          buf = buf.slice(i + OPEN.length);
          inThink = true;
          continue;
        }
        let hold = 0;
        if (!final) {
          for (let k = Math.min(OPEN.length - 1, buf.length); k > 0; k--) {
            if (buf.endsWith(OPEN.slice(0, k))) { hold = k; break; }
          }
        }
        const out = buf.slice(0, buf.length - hold);
        if (out) emit(out);
        buf = buf.slice(buf.length - hold);
        return;
      }
    }
  }

  return {
    push(delta) { buf += delta; process(false); },
    flush() { process(true); }
  };
}

// Потоковая генерация (универсальная для всех бэкендов)
export async function streamChat(messages, onToken, options = {}) {
  const { baseUrl = BASE_URL, model = MODEL } = options;
  
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages,
      temperature: TEMPERATURE,
      max_tokens: 2048, // увеличено для 70B моделей
      stream: true
    })
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`LLM сервер вернул ${res.status}: ${body.slice(0, 200)}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let full = '';
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split('\n');
    buffer = lines.pop();

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (payload === '[DONE]') continue;
      try {
        const json = JSON.parse(payload);
        const delta = json.choices?.[0]?.delta?.content;
        if (delta) {
          full += delta;
          onToken(delta);
        }
      } catch {
        // неполный JSON — пропускаем
      }
    }
  }
  return full;
}

// Проверка доступности LLM-сервера
export async function healthCheck() {
  try {
    // Для Ollama — другой endpoint
    if (BACKEND === 'ollama') {
      const res = await fetch(`${BASE_URL.replace('/v1', '')}/api/tags`, { 
        signal: AbortSignal.timeout(3000) 
      });
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
      const data = await res.json();
      return { 
        ok: true, 
        models: (data.models || []).map(m => m.name),
        backend: BACKEND
      };
    }
    
    // Для llama.cpp и LM Studio — стандартный endpoint
    const res = await fetch(`${BASE_URL}/models`, { 
      signal: AbortSignal.timeout(3000) 
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = await res.json();
    return { 
      ok: true, 
      models: (data.data || []).map(m => m.id),
      backend: BACKEND
    };
  } catch (e) {
    return { ok: false, error: e.message, backend: BACKEND };
  }
}

// Мониторинг ресурсов (для Ryzen AI)
export async function getResourceUsage() {
  try {
    // Для Ollama можно получить информацию о модели
    if (BACKEND === 'ollama') {
      const res = await fetch(`${BASE_URL.replace('/v1', '')}/api/ps`, { 
        signal: AbortSignal.timeout(3000) 
      });
      if (res.ok) {
        const data = await res.json();
        return {
          backend: BACKEND,
          models_loaded: data.models?.length || 0,
          // Ollama не возвращает детальную информацию о ресурсах,
          // но можно использовать системные команды
        };
      }
    }
    
    // Системная информация (Linux)
    const os = await import('os');
    return {
      backend: BACKEND,
      cpu_cores: os.cpus().length,
      total_memory_gb: Math.round(os.totalmem() / 1024 / 1024 / 1024),
      free_memory_gb: Math.round(os.freemem() / 1024 / 1024 / 1024),
      used_memory_percent: Math.round((1 - os.freemem() / os.totalmem()) * 100)
    };
  } catch (e) {
    return { error: e.message };
  }
}
