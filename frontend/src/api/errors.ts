import type { TFunction } from "i18next"
import { useTranslation } from "react-i18next"

import { ApiError } from "./fetcher"

// One entry per error code the backend (or the fetcher) can return. Keys are written out
// statically so i18next-cli sees them; a dynamic `errors.${code}` would get them deleted.
const messages = {
  absence_dates_invalid: (t: TFunction) => t("errors.absence_dates_invalid"),
  absence_overlaps: (t: TFunction) => t("errors.absence_overlaps"),
  admin_required: (t: TFunction) => t("errors.admin_required"),
  absence_not_found: (t: TFunction) => t("errors.absence_not_found"),
  allocation_dates_invalid: (t: TFunction) =>
    t("errors.allocation_dates_invalid"),
  allocation_not_found: (t: TFunction) => t("errors.allocation_not_found"),
  allocation_project_invalid: (t: TFunction) =>
    t("errors.allocation_project_invalid"),
  allocation_user_invalid: (t: TFunction) =>
    t("errors.allocation_user_invalid"),
  auth_cancelled: (t: TFunction) => t("errors.auth_cancelled"),
  auth_domain: (t: TFunction) => t("errors.auth_domain"),
  auth_failed: (t: TFunction) => t("errors.auth_failed"),
  auth_origin_invalid: (t: TFunction) => t("errors.auth_origin_invalid"),
  auth_required: (t: TFunction) => t("errors.auth_required"),
  auth_unknown_user: (t: TFunction) => t("errors.auth_unknown_user"),
  billing_forbidden: (t: TFunction) => t("errors.billing_forbidden"),
  billing_month_locked: (t: TFunction) => t("errors.billing_month_locked"),
  billing_month_not_over: (t: TFunction) => t("errors.billing_month_not_over"),
  billing_period_not_found: (t: TFunction) =>
    t("errors.billing_period_not_found"),
  category_invalid: (t: TFunction) => t("errors.category_invalid"),
  file_filter_missing: (t: TFunction) => t("errors.file_filter_missing"),
  file_not_found: (t: TFunction) => t("errors.file_not_found"),
  file_too_large: (t: TFunction) => t("errors.file_too_large"),
  file_type_unsupported: (t: TFunction) => t("errors.file_type_unsupported"),
  files_unavailable: (t: TFunction) => t("errors.files_unavailable"),
  github_not_set_up: (t: TFunction) => t("errors.github_not_set_up"),
  project_github_repo_taken: (t: TFunction) =>
    t("errors.project_github_repo_taken"),
  github_signature_invalid: (t: TFunction) =>
    t("errors.github_signature_invalid"),
  category_name_taken: (t: TFunction) => t("errors.category_name_taken"),
  category_not_found: (t: TFunction) => t("errors.category_not_found"),
  billing_timer_running: (t: TFunction) => t("errors.billing_timer_running"),
  calendar_range_too_long: (t: TFunction) =>
    t("errors.calendar_range_too_long"),
  capacity_forbidden: (t: TFunction) => t("errors.capacity_forbidden"),
  capacity_user_invalid: (t: TFunction) => t("errors.capacity_user_invalid"),
  comment_forbidden: (t: TFunction) => t("errors.comment_forbidden"),
  comment_not_found: (t: TFunction) => t("errors.comment_not_found"),
  comment_target_invalid: (t: TFunction) => t("errors.comment_target_invalid"),
  comment_reply_invalid: (t: TFunction) => t("errors.comment_reply_invalid"),
  cost_rate_archived: (t: TFunction) => t("errors.cost_rate_archived"),
  cost_rate_date_taken: (t: TFunction) => t("errors.cost_rate_date_taken"),
  cost_rate_not_found: (t: TFunction) => t("errors.cost_rate_not_found"),
  cost_rate_user_invalid: (t: TFunction) => t("errors.cost_rate_user_invalid"),
  customer_logo_invalid: (t: TFunction) => t("errors.customer_logo_invalid"),
  customer_logo_not_found: (t: TFunction) =>
    t("errors.customer_logo_not_found"),
  customer_name_taken: (t: TFunction) => t("errors.customer_name_taken"),
  customer_not_found: (t: TFunction) => t("errors.customer_not_found"),
  health_database_unavailable: (t: TFunction) =>
    t("errors.health_database_unavailable"),
  network: (t: TFunction) => t("errors.network"),
  oauth_client_unknown: (t: TFunction) => t("errors.oauth_client_unknown"),
  oauth_redirect_invalid: (t: TFunction) => t("errors.oauth_redirect_invalid"),
  oauth_request_invalid: (t: TFunction) => t("errors.oauth_request_invalid"),
  notification_not_found: (t: TFunction) => t("errors.notification_not_found"),
  rate_missing: (t: TFunction) => t("errors.rate_missing"),
  project_customer_required: (t: TFunction) =>
    t("errors.project_customer_required"),
  project_month_locked: (t: TFunction) => t("errors.project_month_locked"),
  project_name_taken: (t: TFunction) => t("errors.project_name_taken"),
  project_note_not_found: (t: TFunction) => t("errors.project_note_not_found"),
  project_not_found: (t: TFunction) => t("errors.project_not_found"),
  project_owner_invalid: (t: TFunction) => t("errors.project_owner_invalid"),
  task_assignee_invalid: (t: TFunction) => t("errors.task_assignee_invalid"),
  task_blocker_invalid: (t: TFunction) => t("errors.task_blocker_invalid"),
  task_date_out_of_range: (t: TFunction) => t("errors.task_date_out_of_range"),
  task_dates_invalid: (t: TFunction) => t("errors.task_dates_invalid"),
  task_estimate_over_parent: (t: TFunction) =>
    t("errors.task_estimate_over_parent"),
  task_not_found: (t: TFunction) => t("errors.task_not_found"),
  task_parent_invalid: (t: TFunction) => t("errors.task_parent_invalid"),
  task_repeat_invalid: (t: TFunction) => t("errors.task_repeat_invalid"),
  task_move_invalid: (t: TFunction) => t("errors.task_move_invalid"),
  task_move_has_subtasks: (t: TFunction) => t("errors.task_move_has_subtasks"),
  task_move_repeats: (t: TFunction) => t("errors.task_move_repeats"),
  template_dates_invalid: (t: TFunction) => t("errors.template_dates_invalid"),
  template_invalid: (t: TFunction) => t("errors.template_invalid"),
  template_name_taken: (t: TFunction) => t("errors.template_name_taken"),
  token_not_found: (t: TFunction) => t("errors.token_not_found"),
  token_revoked: (t: TFunction) => t("errors.token_revoked"),
  time_entry_forbidden: (t: TFunction) => t("errors.time_entry_forbidden"),
  time_entry_locked: (t: TFunction) => t("errors.time_entry_locked"),
  time_entry_no_running_timer: (t: TFunction) =>
    t("errors.time_entry_no_running_timer"),
  time_entry_not_found: (t: TFunction) => t("errors.time_entry_not_found"),
  time_entry_jour_fixe_over: (t: TFunction) =>
    t("errors.time_entry_jour_fixe_over"),
  time_entry_jour_fixe_rest_missing: (t: TFunction) =>
    t("errors.time_entry_jour_fixe_rest_missing"),
  time_entry_jour_fixe_task_invalid: (t: TFunction) =>
    t("errors.time_entry_jour_fixe_task_invalid"),
  time_entry_jour_fixe_off: (t: TFunction) =>
    t("errors.time_entry_jour_fixe_off"),
  time_entry_task_template: (t: TFunction) =>
    t("errors.time_entry_task_template"),
  time_entry_running: (t: TFunction) => t("errors.time_entry_running"),
  time_entry_task_invalid: (t: TFunction) =>
    t("errors.time_entry_task_invalid"),
  time_entry_user_invalid: (t: TFunction) =>
    t("errors.time_entry_user_invalid"),
  users_change_self: (t: TFunction) => t("errors.users_change_self"),
  users_email_domain: (t: TFunction) => t("errors.users_email_domain"),
  users_email_taken: (t: TFunction) => t("errors.users_email_taken"),
  users_github_login_taken: (t: TFunction) =>
    t("errors.users_github_login_taken"),
  users_not_found: (t: TFunction) => t("errors.users_not_found"),
  view_name_taken: (t: TFunction) => t("errors.view_name_taken"),
  view_not_found: (t: TFunction) => t("errors.view_not_found"),
  view_project_invalid: (t: TFunction) => t("errors.view_project_invalid"),
  view_task_invalid: (t: TFunction) => t("errors.view_task_invalid"),
  work_schedule_date_taken: (t: TFunction) =>
    t("errors.work_schedule_date_taken"),
  work_schedule_not_found: (t: TFunction) =>
    t("errors.work_schedule_not_found"),
  workload_date_out_of_range: (t: TFunction) =>
    t("errors.workload_date_out_of_range"),
  workload_range_too_long: (t: TFunction) =>
    t("errors.workload_range_too_long"),
} as const

type KnownCode = keyof typeof messages

function isKnownCode(code: string | undefined): code is KnownCode {
  return code !== undefined && Object.hasOwn(messages, code)
}

export function errorCode(error: unknown): string | undefined {
  return error instanceof ApiError ? error.code : undefined
}

/** Returns a function that turns an error code (e.g. from a redirect) into a translated
 *  message. */
export function useErrorCodeMessage(): (code: string | undefined) => string {
  const { t } = useTranslation()
  return (code) => (isKnownCode(code) ? messages[code](t) : t("errors.unknown"))
}

/** Returns a function that turns any API error into a translated message. */
export function useApiErrorMessage(): (error: unknown) => string {
  const message = useErrorCodeMessage()
  return (error) => message(errorCode(error))
}
