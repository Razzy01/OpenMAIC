#!/usr/bin/env node
/**
 * Puts the product name into the translated UI text.
 *
 * Upstream's locale files say "OpenMAIC" in user-facing strings (welcome
 * tour, About, connection messages). This swaps it for the brand name in
 * every locale, then sets the product's own copy (tagline, About text). It
 * is idempotent: after merging an upstream release, take upstream's locale
 * files if they conflict and run it again.
 *
 *   node scripts/brand/rename-text.mjs          # rewrite files
 *   node scripts/brand/rename-text.mjs --check  # list files still unbranded
 */
import fs from 'node:fs';
import path from 'node:path';

const FROM = 'OpenMAIC';
const TO = 'Studyzi';
const DIRS = ['lib/i18n/locales', 'lib/i18n/workbench-locales'];

/** Product copy per locale: "key" (unique in each file) -> text. */
const COPY = {
  slogan: {
    'en-US': 'Learn anything, the easy way. Your AI teacher is ready.',
    'ar-SA': 'تعلّم أي شيء بسهولة. معلمك الذكي جاهز.',
    'de-DE': 'Lerne alles – ganz einfach. Deine KI-Lehrkraft ist bereit.',
    'es-MX': 'Aprende lo que quieras, de forma fácil. Tu profesor con IA está listo.',
    'fr-FR': 'Apprenez tout, simplement. Votre professeur IA est prêt.',
    'ja-JP': '何でも、かんたんに学べる。AI先生が待っています。',
    'ko-KR': '무엇이든 쉽게 배우세요. AI 선생님이 준비되어 있어요.',
    'pt-BR': 'Aprenda qualquer coisa, do jeito fácil. Seu professor de IA está pronto.',
    'ru-RU': 'Учитесь чему угодно — легко. Ваш ИИ-учитель уже готов.',
    'vi-VN': 'Học mọi thứ thật dễ dàng. Giáo viên AI của bạn đã sẵn sàng.',
    'zh-CN': '轻松学习任何知识。你的 AI 老师已就位。',
    'zh-TW': '輕鬆學習任何知識。你的 AI 老師已就位。',
  },
  aboutBody: {
    'en-US':
      'Studyzi turns any topic into an interactive class with an AI teacher and classmates. Built on the open-source OpenMAIC project (MIT license).',
    'ar-SA':
      'يحوّل Studyzi أي موضوع إلى حصة تفاعلية مع معلم وزملاء بالذكاء الاصطناعي. مبني على مشروع OpenMAIC مفتوح المصدر (ترخيص MIT).',
    'de-DE':
      'Studyzi macht aus jedem Thema eine interaktive Unterrichtsstunde mit KI-Lehrkraft und KI-Mitschülern. Basiert auf dem Open-Source-Projekt OpenMAIC (MIT-Lizenz).',
    'es-MX':
      'Studyzi convierte cualquier tema en una clase interactiva con un profesor y compañeros de IA. Basado en el proyecto de código abierto OpenMAIC (licencia MIT).',
    'fr-FR':
      "Studyzi transforme n'importe quel sujet en cours interactif avec un professeur et des camarades IA. Basé sur le projet open source OpenMAIC (licence MIT).",
    'ja-JP':
      'Studyziは、どんなテーマもAI先生とAIクラスメイトがいるインタラクティブな授業に変えます。オープンソースのOpenMAICプロジェクト（MITライセンス）がベースです。',
    'ko-KR':
      'Studyzi는 어떤 주제든 AI 선생님, AI 친구들과 함께하는 인터랙티브 수업으로 바꿔 줍니다. 오픈소스 프로젝트 OpenMAIC(MIT 라이선스)를 기반으로 합니다.',
    'pt-BR':
      'O Studyzi transforma qualquer assunto em uma aula interativa com professor e colegas de IA. Baseado no projeto de código aberto OpenMAIC (licença MIT).',
    'ru-RU':
      'Studyzi превращает любую тему в интерактивный урок с ИИ-учителем и одноклассниками. Основано на проекте с открытым исходным кодом OpenMAIC (лицензия MIT).',
    'vi-VN':
      'Studyzi biến mọi chủ đề thành một lớp học tương tác với giáo viên và bạn học AI. Xây dựng trên dự án mã nguồn mở OpenMAIC (giấy phép MIT).',
    'zh-CN':
      'Studyzi 能把任何主题变成一堂由 AI 老师和 AI 同学陪伴的互动课。基于开源项目 OpenMAIC（MIT 许可证）构建。',
    'zh-TW':
      'Studyzi 能把任何主題變成一堂由 AI 老師和 AI 同學陪伴的互動課。基於開源專案 OpenMAIC（MIT 授權）打造。',
  },
};

function setCopy(text, locale) {
  let next = text;
  for (const [key, byLocale] of Object.entries(COPY)) {
    const value = byLocale[locale];
    if (!value) continue;
    // "key": "a JSON string, escapes included"
    const re = new RegExp(`("${key}":\\s*)"(?:[^"\\\\]|\\\\.)*"`);
    if (!re.test(next)) throw new Error(`${locale}: "${key}" not found`);
    next = next.replace(re, (_, head) => head + JSON.stringify(value));
  }
  return next;
}

const check = process.argv.includes('--check');
const changed = [];

for (const dir of DIRS) {
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    const file = path.join(dir, name);
    const text = fs.readFileSync(file, 'utf8');
    let next = text.split(FROM).join(TO);
    if (dir === 'lib/i18n/locales') next = setCopy(next, name.replace(/\.json$/, ''));
    if (next !== text) {
      changed.push(file.split(path.sep).join('/'));
      if (!check) fs.writeFileSync(file, next);
    }
  }
}

if (check) {
  console.log(changed.length ? `Still unbranded:\n  ${changed.join('\n  ')}` : 'All brand.');
  process.exitCode = changed.length ? 1 : 0;
} else {
  console.log(changed.length ? `Renamed in ${changed.length} files.` : 'Nothing to rename.');
}
