// scripts/sync-documents.js — синхронизация общих документов с центрального сервера
// Запускается по cron раз в час (или вручную)
//
// Использование:
//   node scripts/sync-documents.js
//
// Требует настройки в .env:
//   CENTRAL_SERVER=http://helpdesk-central.company.local:3000
//   NODE_ID=it-department
//   SYNC_ENABLED=true

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Загрузка .env
const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([\w]+)\s*=\s*(.+?)\s*$/);
    if (m && !line.trim().startsWith('#')) process.env[m[1]] = m[2];
  }
}

const { listDocuments, insertDocument, deleteDocument } = await import('../lib/db.js');
const { chunkDocument } = await import('../lib/rag.js');

const CENTRAL_SERVER = process.env.CENTRAL_SERVER;
const NODE_ID = process.env.NODE_ID || 'default';
const SYNC_ENABLED = process.env.SYNC_ENABLED === 'true';

if (!SYNC_ENABLED) {
  console.log('Синхронизация отключена (SYNC_ENABLED=false)');
  process.exit(0);
}

if (!CENTRAL_SERVER) {
  console.error('Ошибка: не указан CENTRAL_SERVER в .env');
  process.exit(1);
}

async function syncDocuments() {
  console.log(`\n=== Синхронизация документов ===`);
  console.log(`Узел: ${NODE_ID}`);
  console.log(`Центральный сервер: ${CENTRAL_SERVER}\n`);

  try {
    // Получаем список общих документов с центрального сервера
    const res = await fetch(`${CENTRAL_SERVER}/api/shared-documents`);
    if (!res.ok) {
      console.error(`Ошибка получения документов: ${res.status}`);
      process.exit(1);
    }

    const sharedDocs = await res.json();
    console.log(`Получено общих документов: ${sharedDocs.length}`);

    // Получаем локальные документы (только общие, помеченные как synced)
    const localDocs = listDocuments().filter(d => d.synced_from_central);
    console.log(`Локальных синхронизированных документов: ${localDocs.length}`);

    // Определяем, какие документы нужно добавить/обновить/удалить
    const centralIds = new Set(sharedDocs.map(d => d.id));
    const localIds = new Set(localDocs.map(d => d.central_id));

    // Документы для добавления (есть в центре, нет локально)
    const toAdd = sharedDocs.filter(d => !localIds.has(d.id));
    console.log(`\nК добавлению: ${toAdd.length}`);

    // Документы для удаления (есть локально, нет в центре)
    const toRemove = localDocs.filter(d => !centralIds.has(d.central_id));
    console.log(`К удалению: ${toRemove.length}`);

    // Документы для обновления (есть везде, но изменились)
    const toUpdate = sharedDocs.filter(d => {
      const local = localDocs.find(l => l.central_id === d.id);
      return local && local.updated_at < d.updated_at;
    });
    console.log(`К обновлению: ${toUpdate.length}`);

    // Добавляем новые документы
    for (const doc of toAdd) {
      console.log(`+ ${doc.title}`);
      const chunks = chunkDocument(doc.content);
      const id = insertDocument(
        doc.title,
        doc.category,
        doc.content,
        chunks,
        { synced_from_central: true, central_id: doc.id }
      );
    }

    // Удаляем устаревшие документы
    for (const doc of toRemove) {
      console.log(`- ${doc.title}`);
      deleteDocument(doc.id);
    }

    // Обновляем изменённые документы
    for (const doc of toUpdate) {
      console.log(`~ ${doc.title}`);
      const local = localDocs.find(l => l.central_id === doc.id);
      deleteDocument(local.id);
      const chunks = chunkDocument(doc.content);
      insertDocument(
        doc.title,
        doc.category,
        doc.content,
        chunks,
        { synced_from_central: true, central_id: doc.id }
      );
    }

    console.log(`\n=== Синхронизация завершена ===`);
    console.log(`Добавлено: ${toAdd.length}`);
    console.log(`Удалено: ${toRemove.length}`);
    console.log(`Обновлено: ${toUpdate.length}`);

  } catch (e) {
    console.error(`Ошибка синхронизации: ${e.message}`);
    process.exit(1);
  }
}

syncDocuments();
