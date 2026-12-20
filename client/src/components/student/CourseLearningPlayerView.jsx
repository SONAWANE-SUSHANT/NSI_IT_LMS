import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Play,
  Pause,
  Video,
  Clock,
  BookOpen,
  Calendar,
  User,
  Star,
  Share2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  ExternalLink,
  Download,
  AlertCircle,
  Sparkles,
  MessageSquare,
  Bell,
  Check,
  Radio,
  Award,
  Maximize2,
  Minimize2,
  Tv,
} from 'lucide-react';
import { parseVideoUrl } from '../../utils/videoUtils';
import { isProtectedRecordingProxyUrl } from '../../utils/liveSessionUtils';
import { resolveAuthorizedVideoUrl } from '../../services/liveSessionService';
import { useStudentPortal } from '../../context/StudentPortalContext';
import { recordSessionAccess, markSessionComplete } from '../../services/progressService';
import CourseReviewsSection from './CourseReviewsSection';

const PRIMARY_COLOR = '#4f46e5'; // Indigo matching the design

export default function CourseLearningPlayerView({
  batch,
  courseContent,
  onBack,
}) {
  const navigate = useNavigate();
  const { isViewingAsAdmin, baseRoute } = useStudentPortal();
  const basePath = isViewingAsAdmin ? (baseRoute || '/student') : '/student';

  const course = courseContent?.course || batch?.course || {};
  const modules = courseContent?.modules || [];
  const instructors = courseContent?.instructors || [];

  // Flatten all published lectures across modules
  const allLectures = useMemo(() => {
    const list = [];
    modules.forEach((mod, modIdx) => {
      (mod.lectures || []).forEach((lec) => {
        list.push({
          ...lec,
          module_id: mod.id,
          module_name: mod.name,
          module_index: modIdx,
        });
      });
    });
    return list;
  }, [modules]);

  // Session progress map: sessionId -> { completed, completed_at, last_accessed_at }
  const [sessionProgressMap, setSessionProgressMap] = useState(() => {
    const map = {};
    modules.forEach((mod) => {
      (mod.lectures || []).forEach((lec) => {
        const prog = lec.sessionProgress?.[0];
        if (prog) {
          map[lec.id] = {
            completed: Boolean(prog.completed),
            completed_at: prog.completed_at,
            last_accessed_at: prog.updated_at || prog.last_accessed_at,
          };
        }
      });
    });
    return map;
  });

  const [courseProgress, setCourseProgress] = useState(
    courseContent?.course_progress || null
  );
  const [isCompleting, setIsCompleting] = useState(false);
  const [completeError, setCompleteError] = useState('');

  // Selected active lecture or quiz
  const [selectedLecture, setSelectedLecture] = useState(null);
  const [selectedQuiz, setSelectedQuiz] = useState(null);
  const [expandedModules, setExpandedModules] = useState({});
  const [activeTab, setActiveTab] = useState('overview'); // 'overview' | 'author' | 'notes' | 'announcements' | 'reviews'
  const [shareCopied, setShareCopied] = useState(false);
  const [iframeLoading, setIframeLoading] = useState(true);
  const [videoViewMode, setVideoViewMode] = useState('fit'); // 'fit' | 'tall'
  const [isTheaterMode, setIsTheaterMode] = useState(false);

  // Fullscreen toggle for the learning video player container
  const handleToggleFullscreen = () => {
    const el = document.getElementById('student-course-video-player');
    if (!el) return;
    if (!document.fullscreenElement) {
      if (el.requestFullscreen) el.requestFullscreen();
      else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
    } else {
      if (document.exitFullscreen) document.exitFullscreen();
    }
  };

  // Previous and Next lecture navigation helper
  const currentLectureIndex = useMemo(() => {
    if (!selectedLecture) return -1;
    return allLectures.findIndex((l) => l.id === selectedLecture.id);
  }, [allLectures, selectedLecture]);

  const prevLecture = currentLectureIndex > 0 ? allLectures[currentLectureIndex - 1] : null;
  const nextLecture =
    currentLectureIndex >= 0 && currentLectureIndex < allLectures.length - 1
      ? allLectures[currentLectureIndex + 1]
      : null;

  // Resume / Initialize selected lecture:
  // 1. Incomplete last accessed session from course progress
  // 2. Incomplete accessed session
  // 3. First incomplete session
  // 4. Fallback to first session
  useEffect(() => {
    if (allLectures.length > 0 && !selectedLecture) {
      let targetLecture = null;

      const lastSessionId = courseProgress?.last_session_id;
      if (lastSessionId) {
        const found = allLectures.find((l) => l.id === lastSessionId);
        if (found && !sessionProgressMap[found.id]?.completed) {
          targetLecture = found;
        }
      }

      if (!targetLecture) {
        targetLecture = allLectures.find(
          (l) => sessionProgressMap[l.id]?.last_accessed_at && !sessionProgressMap[l.id]?.completed
        );
      }

      if (!targetLecture) {
        targetLecture = allLectures.find((l) => !sessionProgressMap[l.id]?.completed);
      }

      if (!targetLecture) {
        targetLecture =
          allLectures.find((l) => l.recording_url || l.session_url) || allLectures[0];
      }

      if (targetLecture) {
        setSelectedLecture(targetLecture);
        setExpandedModules((prev) => ({
          ...prev,
          [targetLecture.module_id]: true,
        }));
      }
    }
  }, [allLectures, selectedLecture, courseProgress]);

  // Record session access on lecture select
  useEffect(() => {
    if (selectedLecture?.id) {
      recordSessionAccess(selectedLecture.id)
        .then((data) => {
          if (data) {
            setSessionProgressMap((prev) => ({
              ...prev,
              [selectedLecture.id]: {
                ...prev[selectedLecture.id],
                completed: Boolean(data.completed),
                completed_at: data.completed_at,
                last_accessed_at: data.last_accessed_at,
              },
            }));
          }
        })
        .catch((err) => {
          console.error('Failed to record session access:', err);
        });
    }
  }, [selectedLecture?.id]);

  const handleCompleteSession = async (sessionId) => {
    if (!sessionId || isCompleting) return;
    try {
      setIsCompleting(true);
      setCompleteError('');
      const res = await markSessionComplete(sessionId);

      if (res?.session_progress) {
        setSessionProgressMap((prev) => ({
          ...prev,
          [sessionId]: {
            completed: Boolean(res.session_progress.completed),
            completed_at: res.session_progress.completed_at,
            last_accessed_at: res.session_progress.last_accessed_at,
          },
        }));
      }

      if (res?.course_progress) {
        setCourseProgress(res.course_progress);
      }
    } catch (err) {
      setCompleteError(err.message || 'Failed to mark session as completed');
    } finally {
      setIsCompleting(false);
    }
  };

  // Reset loading whenever selected lecture changes
  useEffect(() => {
    setIframeLoading(true);
  }, [selectedLecture?.id]);

  // Toggle module expansion
  const toggleModule = (modId) => {
    setExpandedModules((prev) => ({
      ...prev,
      [modId]: !prev[modId],
    }));
  };

  // Calculate total course duration in minutes
  const totalDurationMinutes = useMemo(() => {
    return allLectures.reduce((acc, lec) => acc + (Number(lec.duration_minutes) || 0), 0);
  }, [allLectures]);

  const formatDuration = (mins) => {
    if (!mins) return 'Flexible';
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h > 0 && m > 0) return `${h}h ${m}min`;
    if (h > 0) return `${h}h`;
    return `${m}min`;
  };

  // Resolve video URL for selected lecture (completed LIVE classes switch to recording playback)
  const isSelectedLiveType =
    selectedLecture &&
    (selectedLecture.session_type === 'LIVE' || selectedLecture.lecture_type === 'LIVE');
  const isSelectedLive =
    isSelectedLiveType &&
    selectedLecture.status !== 'COMPLETED' &&
    selectedLecture.status !== 'CANCELLED';

  const handleOpenLiveMeeting = () => {
    if (selectedLecture?.session_url) {
      window.open(selectedLecture.session_url, '_blank', 'noopener,noreferrer');
    }
  };

  const rawSelectedRecUrl = selectedLecture
    ? selectedLecture.recording_url ||
      (!isSelectedLiveType ? selectedLecture.session_url : null)
    : null;

  const [resolvedRecUrl, setResolvedRecUrl] = useState('');
  const [resolvingRecUrl, setResolvingRecUrl] = useState(false);
  const [recPlaybackError, setRecPlaybackError] = useState('');
  const [recRetryCount, setRecRetryCount] = useState(0);

  useEffect(() => {
    setRecPlaybackError('');
    if (!selectedLecture || !rawSelectedRecUrl) {
      setResolvedRecUrl('');
      setResolvingRecUrl(false);
      return;
    }

    if (!isProtectedRecordingProxyUrl(rawSelectedRecUrl)) {
      setResolvedRecUrl(rawSelectedRecUrl);
      setResolvingRecUrl(false);
      return;
    }

    let cancelled = false;
    setResolvingRecUrl(true);
    setResolvedRecUrl('');

    resolveAuthorizedVideoUrl(rawSelectedRecUrl, selectedLecture.id)
      .then((url) => {
        if (!cancelled) setResolvedRecUrl(url);
      })
      .catch((err) => {
        if (!cancelled) setRecPlaybackError(err.message || 'Unable to authorize recording stream.');
      })
      .finally(() => {
        if (!cancelled) setResolvingRecUrl(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedLecture?.id, rawSelectedRecUrl, recRetryCount]);

  const selectedRecUrl =
    resolvedRecUrl || (!isProtectedRecordingProxyUrl(rawSelectedRecUrl) ? rawSelectedRecUrl : null);

  const parsedVideo = selectedRecUrl ? parseVideoUrl(selectedRecUrl) : null;

  const handleShare = () => {
    navigator.clipboard.writeText(window.location.href);
    setShareCopied(true);
    setTimeout(() => setShareCopied(false), 2500);
  };

  const currentLectureNotes = (selectedLecture?.notes || []).filter(
    (n) => n.status !== 'INACTIVE'
  );

  return (
    <div className="space-y-3 sm:space-y-4 animate-fadeIn pb-8 sm:pb-12">
      {/* ── Top Header Bar (Ultra-Compact Responsive Card ~120-130px) ── */}
      <div className="bg-white rounded-xl sm:rounded-2xl border border-slate-200/80 p-3 sm:px-5 sm:py-3.5 shadow-xs">
        {/* Course Info & Top Actions */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4">
          <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
            {/* Back Arrow Button */}
            <button
              onClick={onBack}
              title="Back to Enrolled Courses"
              className="mt-0.5 sm:mt-0 p-1.5 sm:p-2 rounded-lg sm:rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 hover:text-slate-900 transition-colors shadow-2xs shrink-0 min-h-[32px] min-w-[32px] flex items-center justify-center cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>

            <div className="min-w-0 flex-1">
              {/* 1. Course title + course code */}
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <h1 className="text-sm sm:text-base lg:text-lg font-black text-slate-900 tracking-tight break-words leading-tight">
                  {course.name || batch?.name}
                </h1>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 shrink-0">
                  {course.category || course.code || 'Curriculum'}
                </span>
              </div>

              {/* 2. Lesson count • Duration • Rating */}
              <div className="flex flex-wrap items-center gap-2 sm:gap-3 text-[11px] sm:text-xs font-semibold text-slate-500 mt-1">
                <span className="flex items-center gap-1 text-indigo-600 font-bold">
                  <Play className="w-3 h-3 fill-indigo-600" />
                  <span>{allLectures.length} lessons</span>
                </span>
                <span className="text-slate-300">&bull;</span>
                <span className="flex items-center gap-1">
                  <Clock className="w-3 h-3 text-slate-400" />
                  <span>{formatDuration(totalDurationMinutes)}</span>
                </span>
                <span className="text-slate-300">&bull;</span>
                <span className="flex items-center gap-1 text-amber-600">
                  <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                  <span className="font-bold text-slate-800">4.8</span>
                  <span className="text-slate-400 font-medium">(128 reviews)</span>
                </span>
              </div>
            </div>
          </div>

          {/* 3. Share + Enrollment status (Desktop: Right aligned inline) */}
          <div className="hidden sm:flex items-center gap-2 shrink-0">
            <button
              onClick={handleShare}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg sm:rounded-xl text-xs font-bold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 transition-colors shadow-2xs cursor-pointer min-h-[32px]"
            >
              {shareCopied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  <span className="text-emerald-600">Copied!</span>
                </>
              ) : (
                <>
                  <Share2 className="w-3.5 h-3.5 text-slate-500" />
                  <span>Share</span>
                </>
              )}
            </button>

            <div className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg sm:rounded-xl text-xs font-bold text-white bg-[#4f46e5] shadow-xs min-h-[32px] shrink-0">
              <CheckCircle2 className="w-3.5 h-3.5 text-white/90" />
              <span>Enrolled & Active</span>
            </div>
          </div>
        </div>

        {/* 3. Share + Enrollment status (Mobile: Order 3, compact row right after meta) */}
        <div className="flex sm:hidden items-center justify-between gap-2 mt-2 pt-2 border-t border-slate-100">
          <button
            onClick={handleShare}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 transition-colors shadow-2xs cursor-pointer min-h-[30px]"
          >
            {shareCopied ? (
              <>
                <Check className="w-3 h-3 text-emerald-600" />
                <span className="text-emerald-600">Copied!</span>
              </>
            ) : (
              <>
                <Share2 className="w-3 h-3 text-slate-500" />
                <span>Share</span>
              </>
            )}
          </button>

          <div className="inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold text-white bg-[#4f46e5] shadow-xs min-h-[30px]">
            <CheckCircle2 className="w-3 h-3 text-white/90" />
            <span>Enrolled & Active</span>
          </div>
        </div>

        {/* 4. Compact Course Progress Row */}
        {courseProgress && (
          <div className="mt-2 pt-2 sm:mt-2.5 sm:pt-2.5 border-t border-slate-100 flex flex-col gap-1.5">
            {/* Upper line: Labels & Status */}
            <div className="flex items-center justify-between gap-2 text-[11px] sm:text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-bold text-slate-800 shrink-0">Course Progress</span>
                <span
                  className={`text-[10px] font-bold px-2 py-0.2 rounded-full border shrink-0 ${
                    courseProgress.status === 'COMPLETED'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : courseProgress.status === 'IN_PROGRESS'
                      ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                      : 'bg-slate-50 text-slate-600 border-slate-200'
                  }`}
                >
                  {courseProgress.status === 'COMPLETED'
                    ? 'Completed'
                    : courseProgress.status === 'IN_PROGRESS'
                    ? 'In Progress'
                    : 'Not Started'}
                </span>
                {courseProgress.status === 'COMPLETED' && (
                  <span className="text-[11px] font-semibold text-emerald-600 hidden sm:inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" />
                    Course Completed
                  </span>
                )}
              </div>

              {/* Progress percentage on right */}
              <div className="flex items-center gap-1 text-[11px] sm:text-xs font-bold text-slate-700 shrink-0">
                <span className="text-slate-400 hidden sm:inline font-medium">Overall Completion:</span>
                <span className="text-indigo-600 font-extrabold">{Math.round(courseProgress.progress_percentage || 0)}%</span>
              </div>
            </div>

            {/* Lower line: completed counts & horizontal progress bar */}
            <div className="flex items-center gap-3 sm:gap-4">
              <span className="text-[11px] text-slate-500 font-medium shrink-0">
                {courseProgress.completed_sessions || 0} of {courseProgress.total_sessions || allLectures.length} completed
              </span>

              {/* Horizontal Progress Bar */}
              <div className="flex-1 h-1.5 sm:h-2 bg-slate-100 rounded-full overflow-hidden border border-slate-200/80">
                <div
                  className={`h-full transition-all duration-500 rounded-full ${
                    courseProgress.progress_percentage >= 100
                      ? 'bg-emerald-500'
                      : 'bg-gradient-to-r from-indigo-500 to-indigo-600'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(0, courseProgress.progress_percentage || 0))}%` }}
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ── Main Layout: Optimized Mobile Hierarchy (1. Video/Player -> 2. Lesson Navigation -> 3. Modules & Lessons -> 4. Overview/Tabs) ── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
        {/* ── BLOCK 1: Video Player / Quiz Assessment & Lesson Action Bar (Order 1 on mobile, Left Col on desktop) ── */}
        <div className={`order-1 ${isTheaterMode ? 'lg:col-span-12' : 'lg:col-span-8 lg:col-start-1 lg:row-start-1'} space-y-3.5 sm:space-y-4 transition-all duration-300`}>
          {selectedQuiz ? (
            <div className="bg-white rounded-xl sm:rounded-3xl border border-slate-200/80 p-4 sm:p-8 space-y-5 sm:space-y-6 shadow-xs animate-fadeIn">
              {/* Quiz Header */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 sm:pb-6 border-b border-slate-100">
                <div className="flex items-start gap-3 sm:gap-4">
                  <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-amber-500 text-white flex items-center justify-center font-bold shadow-md shrink-0">
                    <Award className="w-6 h-6 sm:w-7 sm:h-7" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-200">
                        Module Assessment
                      </span>
                      <span className="text-[11px] sm:text-xs text-slate-500 font-semibold truncate">
                        {selectedQuiz.moduleName || 'Curriculum Assessment'}
                      </span>
                    </div>
                    <h2 className="text-lg sm:text-2xl font-extrabold text-slate-900 tracking-tight mt-1 break-words">
                      {selectedQuiz.title}
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5 font-medium truncate">
                      Course: {selectedQuiz.courseName || course.name}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => navigate(`${basePath}/quizzes/${selectedQuiz.id}`)}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-xs sm:text-sm font-bold text-white bg-amber-600 hover:bg-amber-700 shadow-md hover:shadow-lg transition-all self-stretch sm:self-center cursor-pointer shrink-0 min-h-[44px]"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>
                    {selectedQuiz.attempts && selectedQuiz.attempts.length > 0
                      ? selectedQuiz.attempts[0].status === 'IN_PROGRESS'
                        ? 'Resume Assessment'
                        : 'View Results / Retake'
                      : 'Start Assessment'}
                  </span>
                </button>
              </div>

              {/* Metadata Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
                <div className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-slate-50 border border-slate-100/80">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block tracking-wider">Duration</span>
                  <span className="text-xs sm:text-sm font-extrabold text-slate-900 mt-1 block">
                    {selectedQuiz.duration_minutes ? `${selectedQuiz.duration_minutes} Mins` : 'No Limit'}
                  </span>
                </div>
                <div className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-slate-50 border border-slate-100/80">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block tracking-wider">Total Marks</span>
                  <span className="text-xs sm:text-sm font-extrabold text-slate-900 mt-1 block">
                    {Number(selectedQuiz.total_marks || 0)} Marks
                  </span>
                </div>
                <div className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-slate-50 border border-slate-100/80">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block tracking-wider">Passing Marks</span>
                  <span className="text-xs sm:text-sm font-extrabold text-emerald-600 mt-1 block">
                    {selectedQuiz.passing_marks ? `${Number(selectedQuiz.passing_marks)} Marks` : 'N/A'}
                  </span>
                </div>
                <div className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-slate-50 border border-slate-100/80">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block tracking-wider">Max Attempts</span>
                  <span className="text-xs sm:text-sm font-extrabold text-slate-900 mt-1 block">
                    {selectedQuiz.max_attempts || 1} Attempt{selectedQuiz.max_attempts > 1 ? 's' : ''}
                  </span>
                </div>
              </div>

              {/* Description & Instructions */}
              {selectedQuiz.description && (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">About This Assessment</h4>
                  <p className="text-xs text-slate-600 leading-relaxed bg-slate-50 p-3.5 sm:p-4 rounded-xl sm:rounded-2xl border border-slate-100">
                    {selectedQuiz.description}
                  </p>
                </div>
              )}

              {selectedQuiz.instructions && (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Test Instructions</h4>
                  <p className="text-xs text-slate-600 leading-relaxed bg-indigo-50/40 p-3.5 sm:p-4 rounded-xl sm:rounded-2xl border border-indigo-100/80">
                    {selectedQuiz.instructions}
                  </p>
                </div>
              )}

              {/* Attempt History */}
              {selectedQuiz.attempts && selectedQuiz.attempts.length > 0 && (
                <div className="space-y-2 pt-2">
                  <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Your Past Attempts</h4>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl sm:rounded-2xl overflow-hidden text-xs">
                    {selectedQuiz.attempts.map((att) => (
                      <div key={att.id} className="p-3.5 sm:p-4 bg-white flex items-center justify-between flex-wrap gap-2">
                        <div>
                          <span className="font-bold text-slate-900">Attempt #{att.attempt_number}</span>
                          <span className="text-slate-400 text-[11px] ml-2">
                            {att.submitted_at ? new Date(att.submitted_at).toLocaleDateString() : 'In Progress'}
                          </span>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="font-bold text-slate-900">
                            Score: {att.score ?? 0} / {att.total_marks ?? selectedQuiz.total_marks}
                          </span>
                          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                            att.passed ? 'bg-emerald-100 text-emerald-800' : att.status === 'IN_PROGRESS' ? 'bg-amber-100 text-amber-800' : 'bg-rose-100 text-rose-800'
                          }`}>
                            {att.passed ? 'PASSED' : att.status === 'IN_PROGRESS' ? 'IN PROGRESS' : 'FAILED'}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Video Player Box with Responsive Mobile Viewport & Anti-Leak Shield */}
              <div
                id="student-course-video-player"
                className={`bg-black rounded-xl sm:rounded-3xl shadow-lg border border-slate-800 overflow-hidden relative flex items-center justify-center transition-all duration-200 ${
                  videoViewMode === 'tall'
                    ? 'aspect-[4/3] sm:aspect-[16/10] min-h-[260px] sm:min-h-[460px] max-h-[76vh]'
                    : 'aspect-video min-h-[190px] sm:min-h-[360px] max-h-[64vh]'
                } w-full`}
                onContextMenu={(e) => e.preventDefault()}
              >
                {!selectedLecture ? (
                  <div className="text-center p-6 sm:p-8 text-slate-400">
                    <BookOpen className="w-10 h-10 sm:w-12 sm:h-12 mx-auto mb-2.5 text-slate-600 opacity-60" />
                    <h4 className="text-sm sm:text-base font-bold text-slate-200">Select a Lesson to Start</h4>
                    <p className="text-xs text-slate-500 mt-1 max-w-sm">
                      Choose a lecture from the Course Content below.
                    </p>
                  </div>
                ) : isSelectedLive ? (
                  /* LIVE CLASS INTERACTIVE CARD */
                  <div className="w-full h-full p-4 sm:p-10 flex flex-col items-center justify-center text-center bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 text-white">
                    <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-500/20 text-rose-400 border border-rose-500/30 text-[10px] sm:text-xs font-black tracking-wider uppercase mb-2.5 sm:mb-3 animate-pulse">
                      <Radio className="w-3.5 h-3.5" />
                      <span>Live Interactive Session</span>
                    </div>
                    <h3 className="text-base sm:text-2xl font-extrabold max-w-lg mb-1.5 sm:mb-2 leading-snug line-clamp-2 sm:line-clamp-none">
                      {selectedLecture.title}
                    </h3>
                    {selectedLecture.scheduled_at && (
                      <p className="text-[11px] sm:text-xs text-slate-300 font-medium mb-3 sm:mb-4 flex items-center justify-center gap-1.5 flex-wrap">
                        <Calendar className="w-3.5 h-3.5 text-indigo-400" />
                        <span>Scheduled: {new Date(selectedLecture.scheduled_at).toLocaleString([], {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}</span>
                      </p>
                    )}

                    {/* Action: Open Live Meeting Button */}
                    <div className="flex flex-wrap items-center justify-center gap-3 mt-1 w-full xs:w-auto">
                      {selectedLecture.session_url ? (
                        <button
                          type="button"
                          onClick={handleOpenLiveMeeting}
                          className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl sm:rounded-2xl text-xs sm:text-sm font-bold text-white bg-rose-600 hover:bg-rose-700 active:scale-98 transition-all shadow-lg hover:shadow-rose-600/30 cursor-pointer min-h-[44px] w-full xs:w-auto"
                        >
                          <Video className="w-4 h-4" />
                          <span>Join Live Meeting Now</span>
                          <ExternalLink className="w-3.5 h-3.5 opacity-80" />
                        </button>
                      ) : selectedLecture.id ? (
                        <>
                          {(selectedLecture.canJoin || selectedLecture.status === 'LIVE') && (
                            <button
                              type="button"
                              onClick={() => navigate(`${basePath}/live-sessions/${selectedLecture.id}/classroom`)}
                              className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl sm:rounded-2xl text-xs sm:text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 active:scale-98 transition-all shadow-lg cursor-pointer min-h-[44px] w-full xs:w-auto"
                            >
                              <Video className="w-4 h-4" />
                              <span>Enter Live Classroom</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => navigate(`${basePath}/live-sessions/${selectedLecture.id}`)}
                            className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl sm:rounded-2xl text-xs sm:text-sm font-bold text-slate-100 bg-white/10 hover:bg-white/20 border border-white/20 transition-all cursor-pointer min-h-[44px] w-full xs:w-auto"
                          >
                            <Video className="w-4 h-4" />
                            <span>View Live Session Details</span>
                          </button>
                        </>
                      ) : (
                        <span className="text-xs text-slate-400 italic bg-white/10 px-4 py-2 rounded-xl">
                          Live classroom opens before class begins
                        </span>
                      )}
                    </div>
                  </div>
                ) : resolvingRecUrl ? (
                  <div className="flex flex-col items-center justify-center p-8 text-slate-300 w-full h-full bg-slate-950">
                    <div className="w-8 h-8 border-3 border-indigo-500 border-t-transparent rounded-full animate-spin mb-3" />
                    <span className="text-xs font-semibold">Authorizing recording stream…</span>
                  </div>
                ) : recPlaybackError ? (
                  <div className="text-center p-6 sm:p-8 text-rose-300 bg-slate-950 w-full h-full flex flex-col items-center justify-center space-y-2.5">
                    <AlertCircle className="w-10 h-10 mx-auto text-rose-400" />
                    <h4 className="text-sm sm:text-base font-bold text-white">Recording Playback Unavailable</h4>
                    <p className="text-xs text-rose-200 max-w-sm">{recPlaybackError}</p>
                    {isProtectedRecordingProxyUrl(rawSelectedRecUrl) && (
                      <button
                        type="button"
                        onClick={() => setRecRetryCount((c) => c + 1)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-500 cursor-pointer"
                      >
                        Retry Playback
                      </button>
                    )}
                  </div>
                ) : selectedRecUrl && parsedVideo ? (
                  /* RECORDED VIDEO STREAM WITH PROTECTIVE SHIELD & VIEW CONTROLS */
                  <>
                    {/* Top Shield Bar */}
                    <div
                      className="absolute top-0 inset-x-0 h-11 sm:h-14 z-20 pointer-events-auto flex items-center justify-between px-2.5 sm:px-4 bg-gradient-to-b from-black/85 via-black/40 to-transparent select-none"
                      onContextMenu={(e) => e.preventDefault()}
                    >
                      <div className="flex items-center gap-2 min-w-0 pr-2">
                        <span className="text-[9px] sm:text-[10px] font-black uppercase px-2 py-0.5 rounded-md bg-indigo-600/90 text-white tracking-wider shrink-0 shadow-xs">
                          Secure Stream
                        </span>
                        <span className="text-[11px] sm:text-xs font-semibold text-white/90 truncate drop-shadow-xs">
                          {selectedLecture.title}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setVideoViewMode((prev) => (prev === 'fit' ? 'tall' : 'fit'))}
                          className="px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-lg bg-black/60 hover:bg-black/90 text-white/95 text-[10px] sm:text-[11px] font-bold border border-white/25 backdrop-blur-xs flex items-center gap-1 transition-all cursor-pointer shadow-xs min-h-[28px]"
                          title={videoViewMode === 'fit' ? 'Switch to Tall Mode (Optimal for Drive & slides on mobile)' : 'Switch to 16:9 Fit Mode'}
                        >
                          <span>{videoViewMode === 'fit' ? 'Tall' : '16:9'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setIsTheaterMode((prev) => !prev)}
                          className="hidden sm:inline-flex px-2.5 py-1 rounded-lg bg-black/60 hover:bg-black/90 text-white/95 text-[11px] font-bold border border-white/25 backdrop-blur-xs items-center gap-1 transition-all cursor-pointer shadow-xs min-h-[28px]"
                          title="Toggle Theater Mode"
                        >
                          <span>{isTheaterMode ? 'Standard' : 'Theater'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={handleToggleFullscreen}
                          className="p-1.5 rounded-lg bg-black/60 hover:bg-black/90 text-white/95 border border-white/25 backdrop-blur-xs transition-all cursor-pointer shadow-xs min-h-[28px] min-w-[28px] flex items-center justify-center"
                          title="Fullscreen Mode"
                        >
                          <Maximize2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {parsedVideo.type === 'video' ? (
                      <video
                        key={parsedVideo.embedUrl}
                        src={parsedVideo.embedUrl}
                        controls
                        preload="metadata"
                        controlsList="nodownload"
                        onContextMenu={(e) => e.preventDefault()}
                        onError={() =>
                          setRecPlaybackError(
                            'Unable to stream this recording. Please click Retry Playback.'
                          )
                        }
                        autoPlay
                        playsInline
                        className="w-full h-full object-contain"
                      >
                        Your browser does not support HTML5 video streaming.
                      </video>
                    ) : (
                      <div className="relative w-full h-full">
                        {iframeLoading && (
                          <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950 text-slate-300 z-10">
                            <div className="w-7 h-7 sm:w-8 sm:h-8 border-3 border-indigo-500 border-t-transparent rounded-full animate-spin mb-2 sm:mb-3" />
                            <span className="text-xs font-semibold">Loading Lecture Video…</span>
                          </div>
                        )}
                        <iframe
                          src={parsedVideo.embedUrl}
                          title={selectedLecture.title}
                          className="w-full h-full border-0 absolute inset-0"
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                          allowFullScreen
                          onLoad={() => setIframeLoading(false)}
                        />
                      </div>
                    )}
                  </>
                ) : (
                  /* PENDING / PROCESSING / FAILED RECORDING STATE */
                  <div className="text-center p-6 sm:p-8 text-slate-400 bg-slate-900/90 w-full h-full flex flex-col items-center justify-center">
                    <Video className="w-10 h-10 sm:w-12 sm:h-12 mx-auto mb-2 text-indigo-400 opacity-60" />
                    <h4 className="text-sm sm:text-base font-bold text-slate-200">
                      {selectedLecture.title}
                    </h4>
                    <p className="text-xs text-slate-400 mt-1 max-w-sm">
                      {selectedLecture.recording_status === 'PROCESSING'
                        ? 'This lecture recording is currently processing and uploading to Google Drive. Please check back shortly.'
                        : selectedLecture.recording_status === 'FAILED'
                        ? 'Recording upload encountered an error and is currently unavailable.'
                        : 'This lecture recording is not available yet. Please check back after the instructor publishes the recording.'}
                    </p>
                  </div>
                )}
              </div>

              {/* ── Lesson Title & Interactive Student Action Bar ── */}
              {selectedLecture && (
                <div className="bg-white rounded-xl sm:rounded-2xl border border-slate-200/80 p-3.5 sm:p-5 shadow-xs flex flex-col gap-3 sm:gap-3.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-100">
                          {selectedLecture.module_name || 'Lesson'}
                        </span>
                        {isSelectedLive ? (
                          <span className="text-[10px] font-bold uppercase tracking-wider text-rose-600 bg-rose-50 px-2 py-0.5 rounded-md border border-rose-100 flex items-center gap-1">
                            <Radio className="w-2.5 h-2.5" />
                            Live Session
                          </span>
                        ) : (
                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600 bg-slate-100 px-2 py-0.5 rounded-md">
                            Recorded Lesson
                          </span>
                        )}
                      </div>
                      <h2 className="text-sm sm:text-lg font-bold text-slate-900 leading-snug break-words">
                        {selectedLecture.title}
                      </h2>
                    </div>

                    {/* Next / Previous Lesson Controls on Mobile & Desktop */}
                    <div className="flex items-center gap-2 self-stretch sm:self-center justify-between sm:justify-start">
                      <button
                        type="button"
                        disabled={!prevLecture}
                        onClick={() => {
                          if (prevLecture) {
                            setSelectedLecture(prevLecture);
                            setSelectedQuiz(null);
                          }
                        }}
                        className="flex-1 sm:flex-none min-h-[36px] sm:min-h-[38px] px-3.5 py-1.5 sm:py-2 rounded-xl text-xs font-bold border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 disabled:pointer-events-none text-slate-700 transition-colors flex items-center justify-center gap-1 cursor-pointer shadow-2xs"
                        title="Previous Lesson"
                      >
                        <span>&larr; Prev</span>
                      </button>

                      <button
                        type="button"
                        disabled={!nextLecture}
                        onClick={() => {
                          if (nextLecture) {
                            setSelectedLecture(nextLecture);
                            setSelectedQuiz(null);
                          }
                        }}
                        className="flex-1 sm:flex-none min-h-[36px] sm:min-h-[38px] px-3.5 py-1.5 sm:py-2 rounded-xl text-xs font-bold border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 disabled:pointer-events-none text-slate-700 transition-colors flex items-center justify-center gap-1 cursor-pointer shadow-2xs"
                        title="Next Lesson"
                      >
                        <span>Next &rarr;</span>
                      </button>
                    </div>
                  </div>

                  {/* Bottom Row: View Mode Controls & Completion Action */}
                  <div className="pt-2.5 sm:pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
                    {/* View Size Mode Pills */}
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[11px] font-bold text-slate-400 mr-1">Player Mode:</span>
                      <button
                        type="button"
                        onClick={() => setVideoViewMode('fit')}
                        className={`min-h-[30px] px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                          videoViewMode === 'fit'
                            ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                            : 'text-slate-500 hover:bg-slate-100 border border-transparent'
                        }`}
                      >
                        16:9 Fit
                      </button>
                      <button
                        type="button"
                        onClick={() => setVideoViewMode('tall')}
                        className={`min-h-[30px] px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                          videoViewMode === 'tall'
                            ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                            : 'text-slate-500 hover:bg-slate-100 border border-transparent'
                        }`}
                      >
                        Tall View
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsTheaterMode((prev) => !prev)}
                        className={`hidden sm:inline-flex min-h-[30px] px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                          isTheaterMode
                            ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                            : 'text-slate-500 hover:bg-slate-100 border border-transparent'
                        }`}
                      >
                        Theater
                      </button>
                    </div>

                    {/* Completion Control or Live Action */}
                    <div className="flex items-center gap-2 w-full sm:w-auto">
                      {isSelectedLive && selectedLecture.session_url ? (
                        <button
                          type="button"
                          onClick={handleOpenLiveMeeting}
                          className="w-full sm:w-auto min-h-[38px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 active:scale-98 text-white text-xs font-bold transition-all shadow-xs hover:shadow-md cursor-pointer"
                        >
                          <Video className="w-3.5 h-3.5" />
                          <span>Join Live Meeting</span>
                          <ExternalLink className="w-3 h-3 opacity-80" />
                        </button>
                      ) : !isSelectedLive ? (
                        sessionProgressMap[selectedLecture.id]?.completed ? (
                          <div className="w-full sm:w-auto min-h-[38px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold shadow-2xs">
                            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                            <span>Completed</span>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleCompleteSession(selectedLecture.id)}
                            disabled={isCompleting}
                            className="w-full sm:w-auto min-h-[38px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 active:scale-98 text-white text-xs font-bold transition-all shadow-xs hover:shadow-md cursor-pointer disabled:opacity-50"
                          >
                            <div className="w-3.5 h-3.5 border-2 border-white rounded-xs flex items-center justify-center">
                              {isCompleting && <span className="w-1.5 h-1.5 bg-white rounded-full animate-ping" />}
                            </div>
                            <span>{isCompleting ? 'Saving...' : 'Mark as Completed'}</span>
                          </button>
                        )
                      ) : null}
                    </div>
                  </div>
                </div>
              )}

              {completeError && (
                <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl flex items-center gap-2 text-xs font-semibold text-rose-700">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{completeError}</span>
                </div>
              )}
            </>
          )}
        </div>

        {/* ── BLOCK 2: "Course content" Playlist (Order 2 on mobile right below player, Sticky Right Column on desktop) ── */}
        <div className={`order-2 ${isTheaterMode ? 'lg:col-span-12 lg:row-start-3' : 'lg:col-span-4 lg:col-start-9 lg:row-start-1 lg:row-span-2 lg:sticky lg:top-6 self-start'} transition-all duration-300 w-full`}>
          <div className="bg-white rounded-xl sm:rounded-3xl border border-slate-200/80 shadow-xs overflow-hidden w-full">
            {/* Sidebar Header */}
            <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900">Course content</h3>
                <span className="text-[11px] sm:text-xs text-slate-500 font-medium">
                  {modules.length} Modules &bull; {allLectures.length} Lessons
                </span>
              </div>
              {courseProgress && (
                <span className="text-[11px] sm:text-xs font-bold px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-100">
                  {courseProgress.completed_sessions || 0}/{courseProgress.total_sessions || allLectures.length} Done
                </span>
              )}
            </div>

            {/* Accordion Module List */}
            <div className="divide-y divide-slate-100 max-h-[60vh] sm:max-h-[78vh] overflow-y-auto">
              {modules.length === 0 ? (
                <div className="p-8 text-center text-slate-400 text-xs font-medium">
                  No modules published yet.
                </div>
              ) : (
                modules.map((mod, modIdx) => {
                  const isExpanded = !!expandedModules[mod.id];
                  const lectures = mod.lectures || [];

                  // Calculate module duration
                  const modDurationMinutes = lectures.reduce(
                    (acc, l) => acc + (Number(l.duration_minutes) || 0),
                    0
                  );

                  return (
                    <div key={mod.id} className="bg-white">
                      {/* Module Header Row */}
                      <div
                        onClick={() => toggleModule(mod.id)}
                        className="px-4 sm:px-5 py-3 sm:py-4 min-h-[46px] sm:min-h-[48px] flex items-center justify-between cursor-pointer hover:bg-slate-50/80 transition-colors select-none"
                      >
                        <div className="min-w-0 pr-2">
                          <h4 className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                            {String(modIdx + 1).padStart(2, '0')}: {mod.name}
                          </h4>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[11px] sm:text-xs font-semibold text-slate-500">
                            {modDurationMinutes > 0 ? `${modDurationMinutes}min` : mod.duration || ''}
                          </span>
                          <div className="p-1 text-slate-400 hover:text-slate-700 transition-colors">
                            {isExpanded ? (
                              <ChevronUp className="w-4 h-4" />
                            ) : (
                              <ChevronDown className="w-4 h-4" />
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Nested Lecture Items & Module Assessments */}
                      {isExpanded && (
                        <div className="bg-slate-50/40 divide-y divide-slate-100/60 border-t border-slate-100">
                          {lectures.length === 0 && (!mod.quizzes || mod.quizzes.length === 0) ? (
                            <div className="p-4 text-center text-xs text-slate-400 italic">
                              No lectures or assessments in this unit yet
                            </div>
                          ) : (
                            <>
                              {lectures.map((lec) => {
                                const isSelected = selectedLecture?.id === lec.id && !selectedQuiz;
                                const isLecLive =
                                  lec.session_type === 'LIVE' || lec.lecture_type === 'LIVE';
                                const isLecCompleted = sessionProgressMap[lec.id]?.completed;
                                const isLecAccessed = !!sessionProgressMap[lec.id]?.last_accessed_at;

                                return (
                                  <div
                                    key={lec.id}
                                    onClick={() => {
                                      setSelectedLecture(lec);
                                      setSelectedQuiz(null);
                                    }}
                                    className={`min-h-[44px] px-3.5 sm:px-5 py-2.5 sm:py-3 flex items-center justify-between cursor-pointer transition-all ${
                                      isSelected
                                        ? 'bg-indigo-50/90 border-l-4 border-[#4f46e5] text-indigo-900 font-bold'
                                        : 'hover:bg-white text-slate-700 font-medium'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1 pr-2">
                                      <div
                                        className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${
                                          isLecCompleted
                                            ? 'bg-emerald-100 text-emerald-700 font-bold'
                                            : isSelected
                                            ? 'bg-indigo-600 text-white'
                                            : isLecLive
                                            ? 'bg-rose-100 text-rose-600'
                                            : isLecAccessed
                                            ? 'bg-indigo-50 text-indigo-600 border border-indigo-200'
                                            : 'bg-slate-200/80 text-slate-600'
                                        }`}
                                      >
                                        {isLecCompleted ? (
                                          <Check className="w-3.5 h-3.5 stroke-[3]" />
                                        ) : isLecLive ? (
                                          <Radio className="w-3 h-3" />
                                        ) : isLecAccessed ? (
                                          <Clock className="w-3 h-3" />
                                        ) : (
                                          <Play className="w-2.5 h-2.5 ml-0.5 fill-current" />
                                        )}
                                      </div>
                                      <span className="text-xs truncate block" title={lec.title}>
                                        {lec.title}
                                      </span>
                                    </div>

                                    <div className="flex items-center gap-1.5 shrink-0">
                                      {isLecCompleted && (
                                        <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                                          ✓ Done
                                        </span>
                                      )}
                                      <span
                                        className={`text-[10px] sm:text-[11px] ${
                                          isSelected
                                            ? 'text-indigo-600 font-bold'
                                            : 'text-slate-400 font-normal'
                                        }`}
                                      >
                                        {lec.duration_minutes
                                          ? `${lec.duration_minutes} min`
                                          : isLecLive
                                          ? 'Live'
                                          : ''}
                                      </span>
                                    </div>
                                  </div>
                                );
                              })}

                              {/* Module Assessments */}
                              {mod.quizzes && mod.quizzes.map((quiz) => {
                                const isQuizSelected = selectedQuiz?.id === quiz.id;
                                const attempt = quiz.attempts?.[0];
                                const hasPassed = attempt?.passed;

                                return (
                                  <div
                                    key={`quiz-${quiz.id}`}
                                    onClick={() => {
                                      setSelectedQuiz({ ...quiz, moduleName: mod.name, courseName: course.name });
                                      setSelectedLecture(null);
                                    }}
                                    className={`min-h-[44px] px-3.5 sm:px-5 py-2.5 sm:py-3 flex items-center justify-between cursor-pointer transition-all ${
                                      isQuizSelected
                                        ? 'bg-amber-50/90 border-l-4 border-amber-500 text-amber-950 font-bold shadow-2xs'
                                        : 'bg-amber-50/25 hover:bg-amber-50/60 text-slate-700 font-medium'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1 pr-2">
                                      <div className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 shadow-2xs ${
                                        isQuizSelected ? 'bg-amber-500 text-white' : 'bg-amber-100 text-amber-700'
                                      }`}>
                                        <Award className="w-3.5 h-3.5" />
                                      </div>
                                      <div className="min-w-0">
                                        <span className="text-xs truncate block font-bold text-slate-900" title={quiz.title}>
                                          {quiz.title}
                                        </span>
                                        <span className="text-[10px] text-amber-700 font-semibold block">
                                          Module Test {quiz.total_marks ? `• ${Number(quiz.total_marks)} Marks` : ''}
                                        </span>
                                      </div>
                                    </div>

                                    <span
                                      className={`text-[10px] font-bold px-2 py-0.5 rounded-md shrink-0 ${
                                        hasPassed
                                          ? 'bg-emerald-100 text-emerald-800'
                                          : attempt
                                          ? 'bg-blue-100 text-blue-800'
                                          : 'bg-amber-100 text-amber-800'
                                      }`}
                                    >
                                      {hasPassed ? 'PASSED' : attempt ? (attempt.status === 'IN_PROGRESS' ? 'IN PROGRESS' : 'COMPLETED') : 'TAKE TEST'}
                                    </span>
                                  </div>
                                );
                              })}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* ── BLOCK 3: Navigation Tabs & Tab Content Panels (Order 3 on mobile, Left Col Row 2 on desktop) ── */}
        {!selectedQuiz && (
          <div className={`order-3 ${isTheaterMode ? 'lg:col-span-12 lg:row-start-2' : 'lg:col-span-8 lg:col-start-1 lg:row-start-2'} space-y-3.5 sm:space-y-4 transition-all duration-300 w-full`}>
            {/* ── Navigation Tabs ── */}
            <div className="flex items-center gap-1.5 sm:gap-2 border-b border-slate-200 overflow-x-auto no-scrollbar py-1 scroll-smooth">
              {[
                { id: 'overview', label: 'Overview' },
                { id: 'author', label: 'Author' },
                { id: 'notes', label: `Notes & Resources (${currentLectureNotes.length})` },
                { id: 'announcements', label: 'Announcements' },
                { id: 'reviews', label: 'Reviews' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`min-h-[36px] sm:min-h-[38px] px-3.5 sm:px-4 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === tab.id
                      ? 'bg-indigo-50 text-[#4f46e5] border border-indigo-200 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800 hover:bg-slate-100/70 border border-transparent'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* ── Tab Content Panels ── */}
            <div className="bg-white rounded-xl sm:rounded-3xl border border-slate-200/80 p-4 sm:p-7 shadow-xs">
              {activeTab === 'overview' && (
                <div className="space-y-5 sm:space-y-6">
                  <div>
                    <h3 className="text-sm sm:text-base font-extrabold text-slate-900 mb-1.5 sm:mb-2">About Course</h3>
                    <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                      {course.description ||
                        'Unlock the power of modern skills with our comprehensive curriculum. Whether you are starting out or looking to enhance your industry readiness, this program provides hands-on modules, recorded lessons, and expert-led projects.'}
                    </p>
                  </div>

                  {/* What You'll Learn Grid (Clean Single-Column on Mobile) */}
                  <div>
                    <h4 className="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-slate-400 mb-2.5 sm:mb-3">
                      What You'll Learn & Key Outcomes
                    </h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 sm:gap-2.5">
                      {[
                        'Master core concepts and production-grade architectures',
                        'Build interactive hands-on real world projects',
                        'Develop best practices in code quality and deployment',
                        'Gain industry certification and portfolio ready skills',
                      ].map((outcome, idx) => (
                        <div
                          key={idx}
                          className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-100 text-xs font-medium text-slate-700"
                        >
                          <CheckCircle2 className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                          <span>{outcome}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Active Lecture Details */}
                  {selectedLecture && (
                    <div className="p-3.5 sm:p-5 rounded-xl sm:rounded-2xl bg-indigo-50/40 border border-indigo-100 space-y-1.5 sm:space-y-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 border border-indigo-200">
                          Current Lesson
                        </span>
                        <span className="text-xs font-bold text-slate-900">
                          {selectedLecture.title}
                        </span>
                      </div>
                      {selectedLecture.description && (
                        <p className="text-xs text-slate-600 leading-relaxed">
                          {selectedLecture.description}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'author' && (
                <div className="space-y-4">
                  <h3 className="text-sm sm:text-base font-extrabold text-slate-900 mb-2.5 sm:mb-3">Course Instructor</h3>
                  {instructors.length === 0 ? (
                    <div className="flex items-center gap-3.5 p-4 rounded-xl sm:rounded-2xl bg-slate-50 border border-slate-200/60">
                      <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-indigo-100 text-indigo-700 flex items-center justify-center font-bold text-base shrink-0">
                        <User className="w-5 h-5 sm:w-6 sm:h-6" />
                      </div>
                      <div>
                        <h4 className="text-xs sm:text-sm font-bold text-slate-900">Faculty Instructor</h4>
                        <p className="text-[11px] sm:text-xs text-slate-500">NSI IT Academy Lead Instructor</p>
                      </div>
                    </div>
                  ) : (
                    instructors.map((ins) => (
                      <div
                        key={ins.id}
                        className="flex flex-col sm:flex-row items-start gap-3.5 sm:gap-4 p-4 sm:p-5 rounded-xl sm:rounded-2xl bg-slate-50 border border-slate-200/60"
                      >
                        <div className="w-12 h-12 sm:w-13 sm:h-13 rounded-2xl bg-indigo-600 text-white flex items-center justify-center font-bold text-base shrink-0 shadow-xs">
                          {ins.photo ? (
                            <img
                              src={ins.photo}
                              alt={ins.first_name}
                              className="w-full h-full object-cover rounded-2xl"
                            />
                          ) : (
                            `${ins.first_name?.[0] || 'I'}${ins.last_name?.[0] || ''}`
                          )}
                        </div>
                        <div className="min-w-0">
                          <h4 className="text-xs sm:text-sm font-bold text-slate-900">
                            Prof. {ins.first_name} {ins.last_name}
                          </h4>
                          <p className="text-xs font-semibold text-indigo-600 mt-0.5">{ins.email}</p>
                          <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                            Senior Industry Mentor and Technical Trainer with extensive expertise in
                            full-stack engineering, production architecture, and hands-on developer
                            mentorship.
                          </p>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {activeTab === 'notes' && (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                    <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                      Study Notes & Resources
                    </h3>
                    <span className="text-[11px] sm:text-xs font-medium text-slate-400">
                      Attached to {selectedLecture?.title || 'current lesson'}
                    </span>
                  </div>

                  {currentLectureNotes.length === 0 ? (
                    <div className="text-center py-8 sm:py-10 bg-slate-50 rounded-xl sm:rounded-2xl border border-dashed border-slate-200">
                      <FileText className="w-7 h-7 sm:w-8 sm:h-8 text-slate-300 mx-auto mb-2" />
                      <p className="text-xs font-medium text-slate-600">
                        No study notes attached to this lesson.
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Course notes and downloadable cheat sheets will show here.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2 sm:space-y-2.5">
                      {currentLectureNotes.map((note) => (
                        <div
                          key={note.id}
                          className="p-3.5 sm:p-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50/80 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 shadow-2xs"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                              <FileText className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <h5 className="text-xs font-bold text-slate-900 truncate">
                                {note.title}
                              </h5>
                              {note.content && (
                                <p className="text-[11px] text-slate-500 truncate">{note.content}</p>
                              )}
                            </div>
                          </div>

                          <a
                            href={note.external_url || note.file_url || '#'}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold text-[#4f46e5] bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 shrink-0 transition-colors cursor-pointer min-h-[34px] w-full sm:w-auto"
                          >
                            <span>Open Resource</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'announcements' && (
                <div className="space-y-4">
                  <h3 className="text-sm sm:text-base font-extrabold text-slate-900 mb-1.5 sm:mb-2">
                    Class Announcements
                  </h3>
                  <div className="p-3.5 sm:p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-start gap-3">
                    <Bell className="w-4 h-4 text-indigo-600 mt-0.5 shrink-0" />
                    <div>
                      <h5 className="text-xs font-bold text-slate-900">
                        Welcome to Batch {batch?.name || batch?.batch_code}!
                      </h5>
                      <p className="text-xs text-slate-600 mt-1">
                        All live classes and recorded sessions are updated in real time. Remember to
                        review lecture notes and submit assignments on schedule.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'reviews' && (
                <CourseReviewsSection
                  courseId={course?.id || batch?.course_id}
                  isEnrolled={true}
                />
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
