import { useEffect, useMemo, useState } from 'react';
import {
  X,
  Video,
  Calendar,
  Clock,
  AlertCircle,
  BookOpen,
  Layers,
  Users,
} from 'lucide-react';
import {
  fetchBatchCourseContent,
  createBatchSession,
} from '../../services/instructorService';
import { updateLiveLecture } from '../../services/liveSessionService';
import { toLocalDateAndTimeInputs } from '../../utils/liveSessionUtils';

const INSTRUCTIONS_MARKER = '\n\nInstructions:\n';

function splitDescriptionAndInstructions(rawDescription = '') {
  if (!rawDescription) return { description: '', instructions: '' };
  const idx = rawDescription.indexOf(INSTRUCTIONS_MARKER);
  if (idx === -1) {
    return { description: rawDescription, instructions: '' };
  }
  return {
    description: rawDescription.slice(0, idx),
    instructions: rawDescription.slice(idx + INSTRUCTIONS_MARKER.length),
  };
}

function combineDescriptionAndInstructions(description, instructions) {
  const cleanDesc = (description || '').trim();
  const cleanInst = (instructions || '').trim();
  if (!cleanInst) return cleanDesc || null;
  if (!cleanDesc) return `Instructions:\n${cleanInst}`;
  return `${cleanDesc}${INSTRUCTIONS_MARKER}${cleanInst}`;
}

export default function ScheduleLiveLectureModal({
  isOpen,
  batches = [],
  initialBatchId = '',
  editingSession = null,
  onClose,
  onSuccess,
}) {
  const isEditMode = Boolean(editingSession);
  const parsedEditDesc = useMemo(
    () => splitDescriptionAndInstructions(editingSession?.description || ''),
    [editingSession]
  );
  const parsedEditDt = useMemo(
    () => toLocalDateAndTimeInputs(editingSession?.scheduled_at),
    [editingSession]
  );

  const [selectedBatchId, setSelectedBatchId] = useState('');
  const [modules, setModules] = useState([]);
  const [modulesLoading, setModulesLoading] = useState(false);
  const [modulesError, setModulesError] = useState('');

  const [moduleId, setModuleId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState('');
  const [scheduledDate, setScheduledDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(60);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  // Initialize form state when modal opens
  useEffect(() => {
    if (!isOpen) return;
    setFormError('');
    setModulesError('');

    if (editingSession) {
      setSelectedBatchId(String(editingSession.batch_id || ''));
      setModuleId(String(editingSession.module_id || ''));
      setTitle(editingSession.title || '');
      setDescription(parsedEditDesc.description);
      setInstructions(parsedEditDesc.instructions);
      setScheduledDate(parsedEditDt.date);
      setStartTime(parsedEditDt.time);
      setDurationMinutes(Number(editingSession.duration_minutes) || 60);
    } else {
      const defaultBatchId = initialBatchId
        ? String(initialBatchId)
        : batches.length > 0
        ? String(batches[0].id)
        : '';
      setSelectedBatchId(defaultBatchId);
      setModuleId('');
      setTitle('');
      setDescription('');
      setInstructions('');
      setScheduledDate('');
      setStartTime('');
      setDurationMinutes(60);
    }
  }, [isOpen, editingSession, initialBatchId, batches, parsedEditDesc, parsedEditDt]);

  const selectedBatch = useMemo(
    () => batches.find((b) => String(b.id) === String(selectedBatchId)) || null,
    [batches, selectedBatchId]
  );

  // Load modules belonging exclusively to the selected batch's course
  useEffect(() => {
    if (!isOpen || !selectedBatchId) {
      setModules([]);
      return;
    }

    let active = true;
    const loadModules = async () => {
      try {
        setModulesLoading(true);
        setModulesError('');
        const data = await fetchBatchCourseContent(selectedBatchId);
        if (!active) return;
        const mods = data?.modules || [];
        setModules(mods);

        if (isEditMode && editingSession?.module_id) {
          setModuleId(String(editingSession.module_id));
        } else if (mods.length > 0) {
          setModuleId((prev) =>
            mods.some((m) => String(m.id) === String(prev)) ? prev : String(mods[0].id)
          );
        } else {
          setModuleId('');
        }
      } catch (err) {
        if (!active) return;
        setModules([]);
        setModuleId('');
        setModulesError(err.message || 'Failed to load modules for selected batch');
      } finally {
        if (active) setModulesLoading(false);
      }
    };

    loadModules();
    return () => {
      active = false;
    };
  }, [isOpen, selectedBatchId, isEditMode, editingSession?.module_id]);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');

    if (!selectedBatchId) {
      setFormError('Please select an assigned batch.');
      return;
    }
    if (!moduleId) {
      setFormError('Please select a course module for this batch.');
      return;
    }
    if (!title.trim()) {
      setFormError('Lecture title is required.');
      return;
    }
    if (!scheduledDate) {
      setFormError('Scheduled date is required.');
      return;
    }
    if (!startTime) {
      setFormError('Start time is required.');
      return;
    }

    const combinedDt = new Date(`${scheduledDate}T${startTime}`);
    if (isNaN(combinedDt.getTime())) {
      setFormError('Please enter a valid scheduled date and start time.');
      return;
    }

    // Prevent scheduling new sessions in the past (1-minute tolerance for immediate schedules)
    if (!isEditMode && combinedDt.getTime() < Date.now() - 60 * 1000) {
      setFormError('Scheduled date and start time cannot be in the past.');
      return;
    }

    const parsedDuration = Number(durationMinutes);
    if (!Number.isInteger(parsedDuration) || parsedDuration < 15 || parsedDuration > 480) {
      setFormError('Duration must be between 15 and 480 minutes.');
      return;
    }

    const fullDescription = combineDescriptionAndInstructions(description, instructions);

    try {
      setSubmitting(true);
      if (isEditMode) {
        await updateLiveLecture(editingSession.id, {
          title: title.trim(),
          description: fullDescription,
          scheduled_at: combinedDt.toISOString(),
          duration_minutes: parsedDuration,
        });
      } else {
        await createBatchSession(selectedBatchId, {
          module_id: Number(moduleId),
          title: title.trim(),
          description: fullDescription,
          session_type: 'LIVE',
          status: 'SCHEDULED',
          scheduled_at: combinedDt.toISOString(),
          duration_minutes: parsedDuration,
        });
      }

      if (onSuccess) onSuccess(isEditMode ? 'updated' : 'created');
      onClose();
    } catch (err) {
      setFormError(err.message || 'Failed to save live lecture.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 overflow-y-auto">
      <div
        className="bg-white rounded-2xl max-w-xl w-full shadow-2xl border border-slate-200 overflow-hidden my-8"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50/80">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-[#e7e9fb] text-[#3c4cb8] rounded-xl">
              <Video className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {isEditMode ? 'Edit Live Lecture' : 'Schedule Live Lecture'}
              </h2>
              <p className="text-xs text-slate-500 font-medium">
                {isEditMode
                  ? 'Update scheduled date, time, duration, or details'
                  : 'Create a batch-specific live interactive classroom session'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close schedule modal"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
          {formError && (
            <div
              role="alert"
              className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-center gap-2 text-xs font-semibold text-rose-700"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {/* Batch Selection */}
          <div>
            <label htmlFor="live-batch-select" className="block text-xs font-bold text-slate-700 mb-1">
              Assigned Batch <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <Users className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
              <select
                id="live-batch-select"
                value={selectedBatchId}
                disabled={isEditMode || batches.length === 0}
                onChange={(e) => setSelectedBatchId(e.target.value)}
                className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-[#3c4cb8] disabled:bg-slate-50 disabled:text-slate-500"
                required
              >
                {batches.length === 0 ? (
                  <option value="">No batches assigned</option>
                ) : (
                  batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.batch_code}) — {b.course?.name || 'Course'}
                    </option>
                  ))
                )}
              </select>
            </div>
            {selectedBatch?.course && (
              <p className="mt-1.5 text-[11px] text-slate-500 font-medium flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5 text-[#3c4cb8]" />
                <span>
                  Course: <strong className="text-slate-700">{selectedBatch.course.name}</strong>
                  {selectedBatch.course.code ? ` (${selectedBatch.course.code})` : ''}
                </span>
              </p>
            )}
          </div>

          {/* Module Selection */}
          <div>
            <label htmlFor="live-module-select" className="block text-xs font-bold text-slate-700 mb-1">
              Course Module <span className="text-rose-500">*</span>
            </label>
            {modulesLoading ? (
              <div className="h-10 bg-slate-100 animate-pulse rounded-xl" />
            ) : modulesError ? (
              <p className="text-xs text-rose-600 bg-rose-50 p-2.5 rounded-xl border border-rose-200">
                {modulesError}
              </p>
            ) : modules.length === 0 ? (
              <p className="text-xs text-amber-700 bg-amber-50 p-2.5 rounded-xl border border-amber-200">
                No active modules found for this batch&apos;s course.
              </p>
            ) : (
              <div className="relative">
                <Layers className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                <select
                  id="live-module-select"
                  value={moduleId}
                  disabled={isEditMode}
                  onChange={(e) => setModuleId(e.target.value)}
                  className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-[#3c4cb8] disabled:bg-slate-50 disabled:text-slate-500"
                  required
                >
                  {modules.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Lecture Title */}
          <div>
            <label htmlFor="live-title-input" className="block text-xs font-bold text-slate-700 mb-1">
              Lecture Title <span className="text-rose-500">*</span>
            </label>
            <input
              id="live-title-input"
              type="text"
              maxLength={250}
              placeholder="e.g. Week 4: REST API Security & JWT Flows"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-[#3c4cb8]"
              required
            />
          </div>

          {/* Date, Start Time, Duration */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="live-date-input" className="block text-xs font-bold text-slate-700 mb-1">
                Scheduled Date <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                <input
                  id="live-date-input"
                  type="date"
                  value={scheduledDate}
                  onChange={(e) => setScheduledDate(e.target.value)}
                  className="w-full pl-8 pr-2.5 py-2.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-[#3c4cb8]"
                  required
                />
              </div>
            </div>

            <div>
              <label htmlFor="live-time-input" className="block text-xs font-bold text-slate-700 mb-1">
                Start Time <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <Clock className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                <input
                  id="live-time-input"
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="w-full pl-8 pr-2.5 py-2.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-[#3c4cb8]"
                  required
                />
              </div>
            </div>

            <div>
              <label htmlFor="live-duration-input" className="block text-xs font-bold text-slate-700 mb-1">
                Duration (Mins) <span className="text-rose-500">*</span>
              </label>
              <input
                id="live-duration-input"
                type="number"
                min="15"
                max="480"
                step="5"
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-[#3c4cb8]"
                required
              />
            </div>
          </div>

          {/* Description */}
          <div>
            <label htmlFor="live-description-input" className="block text-xs font-bold text-slate-700 mb-1">
              Description & Topics
            </label>
            <textarea
              id="live-description-input"
              rows={2}
              placeholder="Summarize key topics and learning objectives..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-[#3c4cb8] resize-none"
            />
          </div>

          {/* Optional Instructions */}
          <div>
            <label htmlFor="live-instructions-input" className="block text-xs font-bold text-slate-700 mb-1">
              Pre-class Instructions (Optional)
            </label>
            <textarea
              id="live-instructions-input"
              rows={2}
              placeholder="e.g. Please review Module 2 slides and keep your IDE ready..."
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-[#3c4cb8] resize-none"
            />
          </div>

          {/* Actions */}
          <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2 text-xs font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl transition-colors cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || modulesLoading || modules.length === 0 || !selectedBatchId}
              className="px-4 py-2 text-xs font-bold text-white bg-[#3c4cb8] hover:bg-[#2e3a8c] rounded-xl shadow-xs transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {submitting
                ? isEditMode
                  ? 'Saving...'
                  : 'Scheduling...'
                : isEditMode
                ? 'Save Changes'
                : 'Schedule Live Lecture'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
