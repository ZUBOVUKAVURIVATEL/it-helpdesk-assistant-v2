# Развёртывание децентрализованной сети IT-ассистентов

## Архитектура

```
┌─────────────────────────────────────────────────────────────┐
│                    Центральный сервер                        │
│         (шарение общих документов, мониторинг)              │
│                  helpdesk-central.company.local             │
└─────────────────────────────────────────────────────────────┘
                              │
                              │ Tailscale VPN
                              │
        ┌─────────────────────┼─────────────────────┐
        │                     │                     │
        ▼                     ▼                     ▼
┌───────────────┐    ┌───────────────┐    ┌───────────────┐
│  Отдел IT     │    │  Отдел HR     │    │  Отдел Бухг.  │
│  Мини-ПК #1   │    │  Мини-ПК #2   │    │  Мини-ПК #3   │
│  Ryzen AI     │    │  Ryzen AI     │    │  Ryzen AI     │
│  128 ГБ RAM   │    │  128 ГБ RAM   │    │  128 ГБ RAM   │
│  Qwen2.5-72B  │    │  Qwen2.5-72B  │    │  Qwen2.5-72B  │
│  (CPU/NPU)    │    │  (CPU/NPU)    │    │  (CPU/NPU)    │
└───────────────┘    └───────────────┘    └───────────────┘
```

## Оборудование

### Мини-ПК на базе AMD Ryzen AI Max+ 395

**Характеристики:**
- **CPU:** AMD Ryzen AI Max+ 395 (16 ядер, 32 потока, Zen 5)
- **NPU:** AMD XDNA 2 (50 TOPS) — для ускорения инференса
- **GPU:** AMD Radeon 8060S (встроенная, 40 CU)
- **RAM:** 128 ГБ DDR5-8000 (unified memory)
- **SSD:** 1 ТБ NVMe
- **Цена:** ~250 000 ₽ (без учёта пошлин и налогов)

**Преимущества:**
- Компактность — можно прикрепить к монитору или поставить на стенд
- Энергоэффективность — ~65 Вт TDP вместо 300+ Вт у десктопной GPU
- Масштабируемость — добавил ещё одну коробочку = новый узел
- Универсальность — если не пригодится для AI, можно использовать как рабочий ПК

**Недостатки:**
- Скорость инференса ниже (~5-10 токенов/сек vs 50-100 на GPU)
- Но для сотрудника это не критично: ответ за 10-20 секунд вместо 2-5

## Программное обеспечение

### 1. Ollama (рекомендуется)

**Почему Ollama:**
- Поддержка CPU/NPU через llama.cpp
- Простая установка и управление моделями
- OpenAI-совместимый API (не нужно переписывать код)
- Поддержка quantized моделей (GGUF) для экономии RAM

**Установка на мини-ПК:**

```bash
# Установка Ollama
curl -fsSL https://ollama.com/install.sh | sh

# Загрузка модели (72B, quantized до ~40 ГБ)
ollama pull qwen2.5:72b

# Запуск сервера
ollama serve
```

**Конфигурация (.env):**
```bash
LLM_BACKEND=ollama
LLM_BASE_URL=http://localhost:11434/v1
LLM_MODEL=qwen2.5:72b
LLM_TEMPERATURE=0.3
```

### 2. llama.cpp (альтернатива)

**Почему llama.cpp:**
- Максимальная производительность на CPU
- Поддержка NPU через AMD Ryzen AI Software
- Гибкая настройка параметров

**Установка:**
```bash
# Клонирование репозитория
git clone https://github.com/ggerganov/llama.cpp
cd llama.cpp

# Сборка с поддержкой AMD ROCm (для NPU)
cmake -B build -DGGML_HIP=ON
cmake --build build --config Release

# Запуск сервера
./build/bin/llama-server \
  --model /path/to/qwen2.5-72b-q4_k_m.gguf \
  --ctx-size 32768 \
  --threads 16 \
  --host 0.0.0.0 \
  --port 8080
```

**Конфигурация (.env):**
```bash
LLM_BACKEND=llama-cpp
LLM_BASE_URL=http://localhost:8080/v1
LLM_MODEL=qwen2.5-72b-q4_k_m
LLM_TEMPERATURE=0.3
```

### 3. AMD Ryzen AI Software (опционально)

**Для максимального использования NPU:**
- Скачать: https://www.amd.com/en/developer/zones/ryzen-ai.html
- Установить драйверы и runtime
- Ollama/llama.cpp автоматически используют NPU через ROCm

## Развёртывание узла

### Шаг 1: Подготовка мини-ПК

```bash
# Обновление системы
sudo apt update && sudo apt upgrade -y

# Установка Node.js 22+
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs

# Установка Ollama
curl -fsSL https://ollama.com/install.sh | sh

# Загрузка модели
ollama pull qwen2.5:72b
```

### Шаг 2: Развёртывание IT-ассистента

```bash
# Клонирование репозитория
git clone https://github.com/your-org/it-helpdesk-assistant
cd it-helpdesk-assistant

# Установка зависимостей
npm install

# Копирование конфигурации
cp .env.example .env
nano .env  # настроить параметры
```

### Шаг 3: Настройка .env

```bash
# Инференс
LLM_BACKEND=ollama
LLM_BASE_URL=http://localhost:11434/v1
LLM_MODEL=qwen2.5:72b
LLM_TEMPERATURE=0.3

# CRAG
CRAG_ENABLED=true
CRAG_THRESHOLD=0.5
CRAG_USE_LLM=false

# Децентрализация
NODE_ID=it-department
NODE_NAME=IT-отдел
CENTRAL_SERVER=http://helpdesk-central.company.local:3000
SYNC_ENABLED=true
SYNC_INTERVAL=3600  # синхронизация раз в час

# Порт
PORT=3000
```

### Шаг 4: Запуск

```bash
# Наполнение базы знаний (локальные инструкции отдела)
npm run seed

# Запуск сервера
npm start

# Или через systemd (для автозапуска)
sudo nano /etc/systemd/system/helpdesk.service
```

**/etc/systemd/system/helpdesk.service:**
```ini
[Unit]
Description=IT Helpdesk Assistant
After=network.target

[Service]
Type=simple
User=helpdesk
WorkingDirectory=/opt/it-helpdesk-assistant
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable helpdesk
sudo systemctl start helpdesk
```

## Синхронизация баз знаний

### Локальная база знаний (специфика отдела)

Каждый узел хранит свои локальные инструкции:
- IT-отдел: инструкции по VPN, принтерам, ПО
- HR-отдел: инструкции по отпускам, больничным, кадрам
- Бухгалтерия: инструкции по 1С, отчётности, документам

### Общие документы (шарятся через центральный сервер)

Центральный сервер хранит общие документы:
- Политики компании
- Общие регламенты
- Контакты отделов

**Синхронизация:**
```bash
# Скрипт синхронизации (запускается по cron раз в час)
0 * * * * /opt/it-helpdesk-assistant/scripts/sync-documents.js
```

**scripts/sync-documents.js:**
```javascript
// Скачивает общие документы с центрального сервера
// и добавляет в локальную базу знаний
```

## Мониторинг

### Локальный мониторинг

```bash
# Статус узла
curl http://localhost:3000/api/health

# Статистика использования
curl http://localhost:3000/api/stats
```

### Централизованный мониторинг

Центральный сервер собирает метрики со всех узлов:
- Количество обращений
- Среднее время ответа
- Использование CPU/RAM/NPU
- Качество ответов (через LLM-as-judge)

**Дашборд:** Grafana + Prometheus (опционально)

## Масштабирование

### Добавление нового узла

1. Купить мини-ПК
2. Установить Ubuntu + Node.js + Ollama
3. Загрузить модель
4. Развернуть IT-ассистент
5. Настроить .env (NODE_ID, NODE_NAME)
6. Зарегистрировать на центральном сервере

**Время развёртывания:** ~30 минут

### Удаление узла

```bash
sudo systemctl stop helpdesk
sudo systemctl disable helpdesk
# Удалить данные (опционально)
rm -rf /opt/it-helpdesk-assistant/data
```

## Экономическое обоснование

### Стоимость

| Статья | Стоимость |
|--------|-----------|
| Мини-ПК Ryzen AI Max+ 395 | ~250 000 ₽ |
| Настройка и развёртывание | ~50 000 ₽ (разово) |
| Электроэнергия (65 Вт × 24/7) | ~15 000 ₽/год |
| **Итого на один узел** | ~315 000 ₽ |

### Экономия

| Статья | Экономия |
|--------|----------|
| Снижение ФОТ первой линии (40% автоматизация) | ~2-3 млн ₽/год |
| Снижение времени решения обращений | ~500 000 ₽/год (продуктивность) |
| **Итого экономия** | ~2.5-3.5 млн ₽/год |

### ROI

- **На один узел:** 315 000 ₽ / (2.5 млн ₽ / 10 отделов) = **1.3 года**
- **На 10 узлов:** 3.15 млн ₽ / 2.5 млн ₽ = **1.3 года**

## Безопасность

### Изоляция данных

- Каждый узел хранит только свою локальную базу знаний
- Общие документы синхронизируются через центральный сервер
- Данные не покидают корпоративную сеть (Tailscale VPN)

### Доступ

- Tailscale VPN — только авторизованные устройства
- Аутентификация — JWT-токены для админки
- Шифрование — HTTPS через Tailscale

## Заключение

Децентрализованная архитектура на мини-ПК с Ryzen AI Max+ 395 обеспечивает:
- **Высокое качество** — модели 70B+ параметров
- **Изоляцию** — каждый отдел работает автономно
- **Масштабируемость** — легко добавить новый узел
- **Экономичность** — низкое энергопотребление, компактность
- **Универсальность** — если не пригодится для AI, можно использовать как рабочий ПК

Это оптимальное решение для крупных организаций с требованиями к безопасности и качеству.
