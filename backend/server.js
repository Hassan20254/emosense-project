// ============================================================
// EmoSense — Backend Proxy Server
// ============================================================
// الهدف من هذا السيرفر: حماية مفتاح Claude API (لا يجب أبدًا وضعه
// داخل كود يعمل في متصفح المستخدم)، واستقبال بيانات إشارات الصوت
// المستخرجة في الواجهة الأمامية، ثم مناداة Claude API من جهة
// السيرفر لتوليد تحليل وتوصيات نصية مخصصة بالعربي.
//
// ملاحظة مهمة: نماذج Claude الحالية لا تدعم استقبال ملفات صوتية
// خام (wav/webm) كمدخل مباشر عبر الـ Messages API. لذلك الفكرة هنا
// هي: نحلل الصوت صوتيًا (رقميًا) في المتصفح أولاً (RMS, ZCR, ...)
// ثم نرسل هذه *القياسات النصية* لـ Claude ليعطي تفسيرًا وتوصيات
// أدق وأغنى من الجدول الثابت المستخدم كـ fallback في الواجهة.
// ============================================================

const express = require('express');
const cors = require('cors');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

const PORT = process.env.PORT || 3001;
const CLAUDE_API_KEY = process.env.CLAUDE_API_KEY;
const CLAUDE_MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-5';

if (!CLAUDE_API_KEY) {
  console.warn('⚠️  تحذير: متغير البيئة CLAUDE_API_KEY غير موجود. راجع ملف .env.example');
}

// فحص صحة السيرفر
app.get('/api/health', (req, res) => {
  res.json({ ok: true, hasApiKey: Boolean(CLAUDE_API_KEY) });
});

// تحليل إشارات المشاعر عبر Claude
app.post('/api/analyze-signals', async (req, res) => {
  if (!CLAUDE_API_KEY) {
    return res.status(500).json({ error: 'CLAUDE_API_KEY غير مُهيّأ على السيرفر' });
  }

  const { rms, zcr, energyVariability, localEmotion, heartRate, gsr } = req.body || {};

  if (
    typeof rms !== 'number' ||
    typeof zcr !== 'number' ||
    typeof energyVariability !== 'number'
  ) {
    return res.status(400).json({ error: 'بيانات إشارات ناقصة أو غير صحيحة' });
  }

  const systemPrompt = `أنت مساعد متخصص في تفسير إشارات فسيولوجية وصوتية لأغراض العافية الشخصية (ليس تشخيصًا طبيًا).
حلّل الأرقام المُعطاة وأعد JSON فقط بدون أي نص إضافي بهذا الشكل:
{
  "emotion": "calm|happy|sad|angry|anxious|stressed|excited|tired|confident|neutral|surprised|focused|fearful",
  "confidence": <60-95>,
  "analysis": "<تحليل موجز من جملتين بالعربي>",
  "tips": [
    {"type":"tip|warn|alert|info","icon":"<emoji>","title":"<عنوان قصير>","text":"<نصيحة عملية>"}
  ]
}`;

  const userPrompt = `القياسات المستخرجة من تسجيل صوتي (محليًا في المتصفح):
- طاقة الصوت (RMS): ${rms.toFixed(4)}
- معدل عبور الصفر (ZCR): ${zcr.toFixed(4)}
- تذبذب الطاقة عبر الزمن: ${energyVariability.toFixed(4)}
- الحالة المبدئية المُقدّرة محليًا: ${localEmotion || 'غير محدد'}
- معدل النبض التقريبي: ${heartRate ?? 'غير متاح'} bpm
- مستوى التعرق (GSR) التقريبي: ${gsr ?? 'غير متاح'}%

حدد الحالة الشعورية الأرجح وقدّم تحليلاً ونصائح عملية قصيرة.`;

  try {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': CLAUDE_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: CLAUDE_MODEL,
        max_tokens: 600,
        system: systemPrompt,
        messages: [{ role: 'user', content: userPrompt }],
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Claude API error ${response.status}: ${errText}`);
    }

    const data = await response.json();
    const rawText = (data.content || []).map((b) => b.text || '').join('');
    const match = rawText.match(/\{[\s\S]*\}/);
    if (!match) throw new Error('لم يتم العثور على JSON صالح في رد Claude');

    const result = JSON.parse(match[0]);
    res.json(result);
  } catch (err) {
    console.error('خطأ في مناداة Claude API:', err.message);
    res.status(502).json({ error: 'تعذّر الحصول على تحليل من Claude', details: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`✅ EmoSense backend يعمل على http://localhost:${PORT}`);
});
