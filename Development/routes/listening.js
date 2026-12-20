import { Router } from 'express'
import supabase from '../lib/supabase.js'
import verifyJWT from '../middleware/verifyJWT.js'
import isAdmin from '../middleware/isAdmin.js'
import hasExamAccess from '../middleware/hasExamAccess.js'

const router = Router()
const BUCKET = 'ListeningMedia'
const EXAMS = ['TEF', 'TCF', 'A1', 'A2', 'B1', 'B2']

// Formats every browser can play. iPhone .mov files must be converted to .mp4 first.
const MEDIA_TYPES = {
  mp3: 'audio', m4a: 'audio', wav: 'audio', ogg: 'audio',
  mp4: 'video', webm: 'video'
}

// ── ADMIN ROUTES ──────────────────────────────────

// Upload step 1: a one-time URL so the browser can send the file straight to storage
router.post('/admin/upload-url', verifyJWT, isAdmin, async (req, res) => {
  const { filename, exam_type } = req.body
  const exam = String(exam_type || '').toUpperCase()
  if (!EXAMS.includes(exam)) return res.status(400).json({ error: 'exam_type must be TEF or TCF' })

  const ext        = String(filename || '').split('.').pop().toLowerCase()
  const media_type = Object.hasOwn(MEDIA_TYPES, ext) ? MEDIA_TYPES[ext] : null
  if (!media_type) return res.status(400).json({ error: 'Use mp3, m4a, wav, ogg, mp4 or webm' })

  const safeName = String(filename).replace(/[^a-zA-Z0-9.\-_]/g, '-')
  const path     = `${exam}/${Date.now()}-${safeName}`

  const { data, error } = await supabase.storage.from(BUCKET).createSignedUploadUrl(path)
  if (error) return res.status(500).json({ error: error.message })

  return res.status(200).json({ signedUrl: data.signedUrl, path: data.path, media_type })
})

// List exercises
router.get('/admin', verifyJWT, isAdmin, async (req, res) => {
  let query = supabase
    .from('listening_exercises')
    .select('id, title, exam_type, media_type, order_num, is_active, listening_questions(id)')
    .order('order_num', { ascending: true })

  if (req.query.exam_type) query = query.eq('exam_type', String(req.query.exam_type).toUpperCase())

  const { data, error } = await query
  if (error) return res.status(500).json({ error: error.message })
  return res.status(200).json({ exercises: data })
})

// Create exercise (after the file has been uploaded)
router.post('/admin', verifyJWT, isAdmin, async (req, res) => {
  const { title, media_path, media_type, order_num } = req.body
  const exam = String(req.body.exam_type || '').toUpperCase()

  if (!EXAMS.includes(exam) || !title || !media_path || !['audio', 'video'].includes(media_type)) {
    return res.status(400).json({ error: 'exam_type, title, media_path and media_type are required' })
  }
  if (!String(media_path).startsWith(`${exam}/`)) {
    return res.status(400).json({ error: 'Invalid media path' })
  }

  const { data, error } = await supabase
    .from('listening_exercises')
    .insert({ exam_type: exam, title, media_path, media_type, order_num: parseInt(order_num) || 1 })
    .select()
    .single()

  if (error) return res.status(500).json({ error: error.message })
  return res.status(201).json({ message: 'Exercise created', exercise: data })
})

// Update exercise
router.patch('/admin/:id', verifyJWT, isAdmin, async (req, res) => {
  const { title, order_num, is_active } = req.body

  const { data, error } = await supabase
    .from('listening_exercises')
    .update({ title, order_num, is_active })
    .eq('id', req.params.id)
    .select()
    .single()

  if (error) return res.status(500).json({ error: error.message })
  return res.status(200).json({ message: 'Updated', exercise: data })
})

// Delete exercise and its media file
router.delete('/admin/:id', verifyJWT, isAdmin, async (req, res) => {
  const { id } = req.params

  const { data: exercise } = await supabase
    .from('listening_exercises').select('media_path').eq('id', id).single()

  const { error } = await supabase.from('listening_exercises').delete().eq('id', id)
  if (error) return res.status(500).json({ error: error.message })

  if (exercise?.media_path) {
    const { error: rmError } = await supabase.storage.from(BUCKET).remove([exercise.media_path])
    if (rmError) console.error('Could not remove listening media:', rmError.message)
  }

  return res.status(200).json({ message: 'Deleted' })
})

// Questions for one exercise
router.get('/admin/:id/questions', verifyJWT, isAdmin, async (req, res) => {
  const { data, error } = await supabase
    .from('listening_questions')
    .select('*')
    .eq('exercise_id', req.params.id)
    .order('order_num', { ascending: true })

  if (error) return res.status(500).json({ error: error.message })
  return res.status(200).json({ questions: data })
})

router.post('/admin/:id/questions', verifyJWT, isAdmin, async (req, res) => {
  const { question_text, options, explanation, order_num } = req.body
  const letter = String(req.body.correct_answer || '').toLowerCase()

  if (!question_text || !Array.isArray(options) || options.length < 2 || options.length > 4) {
    return res.status(400).json({ error: 'Question text and 2 to 4 options are required' })
  }
  if (!/^[a-d]$/.test(letter) || letter.charCodeAt(0) - 97 >= options.length) {
    return res.status(400).json({ error: 'The correct answer must be one of the options' })
  }

  const { data, error } = await supabase
    .from('listening_questions')
    .insert({
      exercise_id:    req.params.id,
      question_text,
      options,
      correct_answer: letter,
      explanation:    explanation || null,
      order_num:      parseInt(order_num) || 1
    })
    .select()
    .single()

  if (error) return res.status(500).json({ error: error.message })
  return res.status(201).json({ message: 'Question added', question: data })
})

router.delete('/admin/questions/:questionId', verifyJWT, isAdmin, async (req, res) => {
  const { error } = await supabase
    .from('listening_questions').delete().eq('id', req.params.questionId)

  if (error) return res.status(500).json({ error: error.message })
  return res.status(200).json({ message: 'Question deleted' })
})

// ── STUDENT ROUTES ────────────────────────────────

// Exercises for an exam. Needs an active enrollment in that course.
router.get('/:examType', verifyJWT, hasExamAccess, async (req, res) => {
  const { data, error } = await supabase
    .from('listening_exercises')
    .select('id, title, media_path, media_type, order_num, listening_questions(id, question_text, options, order_num)')
    .eq('exam_type', req.params.examType.toUpperCase())
    .eq('is_active', true)
    .order('order_num', { ascending: true })

  if (error) return res.status(500).json({ error: error.message })
  const rows = data || []

  // One batch call for all temporary media links (valid 2 hours)
  const urlMap = {}
  if (rows.length) {
    const { data: signed, error: signError } = await supabase.storage
      .from(BUCKET)
      .createSignedUrls(rows.map(r => r.media_path), 7200)
    if (signError) console.error('Signed URL error:', signError.message)
    ;(signed || []).forEach(s => { if (s.signedUrl) urlMap[s.path] = s.signedUrl })
  }

  const exercises = rows.map(e => ({
    id:         e.id,
    title:      e.title,
    media_type: e.media_type,
    media_url:  urlMap[e.media_path] || null,
    questions:  (e.listening_questions || [])
      .sort((a, b) => a.order_num - b.order_num)
      .map(({ id, question_text, options }) => ({ id, question_text, options }))
  }))

  return res.status(200).json({ exercises })
})

// Check one answer
router.post('/check-answer', verifyJWT, async (req, res) => {
  const { question_id, answer } = req.body

  const { data: q, error } = await supabase
    .from('listening_questions')
    .select('correct_answer, explanation')
    .eq('id', question_id)
    .single()

  if (error || !q) return res.status(404).json({ error: 'Question not found' })

  const given = String(answer || '').toLowerCase()
  return res.status(200).json({
    correct:        given === q.correct_answer.toLowerCase(),
    correct_answer: q.correct_answer,
    explanation:    q.explanation
  })
})

export default router