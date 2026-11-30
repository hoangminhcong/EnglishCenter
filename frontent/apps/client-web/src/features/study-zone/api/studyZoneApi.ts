import { API_ENDPOINTS } from '@/services/api/endpoints'
import { ApiClientError, httpClient } from '@/services/api/httpClient'
import type {
  ExerciseAttemptResult,
  StudyExercise,
  StudyTopic,
  StudyZoneCategory,
  SubmitExercisePayload,
} from '@/features/study-zone/types'

export const studyZoneApi = {
  async getTopics(category?: StudyZoneCategory): Promise<StudyTopic[]> {
    const list = await httpClient.get<StudyTopic[]>(API_ENDPOINTS.studyZone.topicsList, {
      category,
    })
    return list
      .filter((t) => t.isPublished && (!category || t.category === category))
      .sort((a, b) => a.orderNumber - b.orderNumber)
  },

  async getExerciseById(exerciseId: string): Promise<StudyExercise | null> {
    try {
      return await httpClient.get<StudyExercise | null>(
        API_ENDPOINTS.studyZone.exerciseDetail(exerciseId),
      )
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 404) return null
      throw err
    }
  },

  async submitExercise(payload: SubmitExercisePayload): Promise<ExerciseAttemptResult> {
    return httpClient.post<ExerciseAttemptResult>(
      API_ENDPOINTS.studyZone.submitExercise(payload.exerciseId),
      payload,
    )
  },
}
