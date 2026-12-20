import supabase from '../lib/supabase.js'

// Only staff, or students with an active enrollment in that exam's course
const hasExamAccess = async (req, res, next) => {
  const course = String(req.params.examType || '').toLowerCase()
  const PRACTICE_COURSES = ['tef', 'tcf', 'a1', 'a2', 'b1', 'b2']
  if (!PRACTICE_COURSES.includes(course)) return res.status(404).json({ error: 'Not found' })

  const { data: me } = await supabase
    .from('students').select('role').eq('id', req.user.sub).single()
  if (me && ['admin', 'super_admin', 'administration', 'tutor'].includes(me.role)) return next()

  const { data, error } = await supabase
    .from('enrollments')
    .select('id')
    .eq('student_id', req.user.sub)
    .eq('status', 'active')
    .eq('course', course)
    .limit(1)

  if (error) return res.status(500).json({ error: error.message })
  if (!data?.length) return res.status(403).json({ error: 'Not enrolled in this course' })
  next()
}

export default hasExamAccess