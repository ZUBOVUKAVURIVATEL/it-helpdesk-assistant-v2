#!/bin/bash
# apply-fixes.sh — автоматическое применение всех исправлений
# Использование: chmod +x apply-fixes.sh && ./apply-fixes.sh

set -e  # Остановка при ошибке

echo "=== Применение исправлений IT Helpdesk Assistant ==="
echo ""

# Проверка, что мы в корне проекта
if [ ! -f "server.js" ]; then
    echo "❌ Ошибка: файл server.js не найден"
    echo "Запустите скрипт из корня проекта it-helpdesk-assistant"
    exit 1
fi

# Проверка наличия папки fixes
if [ ! -d "fixes" ]; then
    echo "❌ Ошибка: папка fixes не найдена"
    echo "Убедитесь, что папка fixes находится в корне проекта"
    exit 1
fi

echo "✅ Проверки пройдены"
echo ""

# Создание бэкапа
echo "📦 Создание бэкапа..."
BACKUP_DIR="backup-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR"
cp server.js "$BACKUP_DIR/" 2>/dev/null || true
cp package.json "$BACKUP_DIR/" 2>/dev/null || true
cp -r lib "$BACKUP_DIR/" 2>/dev/null || true
cp -r public "$BACKUP_DIR/" 2>/dev/null || true
cp -r scripts "$BACKUP_DIR/" 2>/dev/null || true
echo "✅ Бэкап создан: $BACKUP_DIR"
echo ""

# Установка зависимостей
echo "📥 Установка зависимостей..."
npm install express-rate-limit
echo "✅ Зависимости установлены"
echo ""

# Копирование файлов
echo "📝 Применение исправлений..."

# Сервер
cp fixes/server.js ./server.js
echo "  ✅ server.js"

# Библиотеки
cp fixes/lib/db.js ./lib/db.js
echo "  ✅ lib/db.js"

cp fixes/lib/crag.js ./lib/crag.js
echo "  ✅ lib/crag.js"

cp fixes/lib/llm.js ./lib/llm.js
echo "  ✅ lib/llm.js"

# Клиент
cp fixes/public/admin.html ./public/admin.html
echo "  ✅ public/admin.html"

cp fixes/public/index.html ./public/index.html
echo "  ✅ public/index.html"

# Скрипты
cp fixes/scripts/evaluate-auto.js ./scripts/evaluate-auto.js
echo "  ✅ scripts/evaluate-auto.js"

cp fixes/scripts/sync-documents.js ./scripts/sync-documents.js
echo "  ✅ scripts/sync-documents.js"

# Конфигурация
if [ ! -f ".env" ]; then
    cp fixes/.env.example ./.env
    echo "  ✅ .env (создан из .env.example)"
else
    echo "  ⚠️  .env уже существует, пропускаем (проверьте настройки вручную)"
fi

cp fixes/package.json ./package.json
echo "  ✅ package.json"

echo ""
echo "✅ Все файлы применены"
echo ""

# Создание документации
echo "📚 Копирование документации..."
mkdir -p docs
cp fixes/docs/DEPLOYMENT.md ./docs/DEPLOYMENT.md 2>/dev/null || true
cp fixes/CRAG_GUIDE.md ./CRAG_GUIDE.md 2>/dev/null || true
cp fixes/QUICKSTART.md ./QUICKSTART.md 2>/dev/null || true
cp fixes/FINAL.md ./FINAL.md 2>/dev/null || true
echo "✅ Документация скопирована"
echo ""

# Создание папки tests
echo "🧪 Копирование тестов..."
mkdir -p tests
cp fixes/tests/security.test.js ./tests/security.test.js 2>/dev/null || true
echo "✅ Тесты скопированы"
echo ""

echo "=========================================="
echo "✅ ВСЕ ИСПРАВЛЕНИЯ ПРИМЕНЕНЫ УСПЕШНО!"
echo "=========================================="
echo ""
echo "Следующие шаги:"
echo ""
echo "1. Настройте .env:"
echo "   nano .env"
echo ""
echo "2. Запустите сервер:"
echo "   npm start"
echo ""
echo "3. Проверьте исправления:"
echo "   - XSS: создайте документ с заголовком <script>alert(1)</script>"
echo "   - Rate limiting: отправьте 11 запросов подряд"
echo "   - Валидация: отправьте вопрос длиной 1500 символов"
echo "   - История: обновите страницу, история должна сохраниться"
echo ""
echo "4. Запустите тесты:"
echo "   node --test tests/security.test.js"
echo ""
echo "5. Запустите оценку качества:"
echo "   npm run eval-auto"
echo ""
echo "6. Запушьте на GitHub:"
echo "   git add ."
echo "   git commit -m 'Добавлены исправления безопасности, CRAG и децентрализация'"
echo "   git push origin main"
echo ""
echo "Документация:"
echo "  - FINAL.md — финальная сводка для диплома"
echo "  - CRAG_GUIDE.md — руководство по CRAG"
echo "  - docs/DEPLOYMENT.md — развёртывание на мини-ПК"
echo "  - QUICKSTART.md — быстрый старт"
echo ""
echo "Удачи на защите! 🚀"
