#[cfg(target_os = "android")]
mod android_platform;
mod atlas;
pub mod backup;
pub mod coach;
pub mod commands;
pub mod credentials;
mod encrypted;
pub mod execution;
pub mod import;
mod inbox;
mod insights;
pub mod library;
pub mod maps;
pub mod metrics;
mod nearby;
mod performance;
pub mod planner;
mod platform_credentials;
mod question;
mod recording;
pub mod review;
mod seasons;
pub mod storage;
pub mod tracking;
mod workout;
mod year;

#[derive(Debug, PartialEq, Eq, serde::Serialize)]
pub struct AppInfo {
    pub name: &'static str,
    pub focus: &'static str,
    pub import_format: &'static str,
    pub local_first: bool,
}

pub fn app_info() -> AppInfo {
    AppInfo {
        name: "CorrePlatano",
        focus: "running-and-walking",
        import_format: "FIT",
        local_first: true,
    }
}

#[tauri::command]
fn get_app_info() -> AppInfo {
    app_info()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    use tauri::{Emitter as _, Manager as _};

    let builder = tauri::Builder::default();
    #[cfg(target_os = "android")]
    let builder = builder
        .plugin(inbox::android())
        .plugin(recording::android());
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(coach::CoachProbeRuns::default())
        .manage(commands::opened_files::OpenedFitUrls::default())
        .setup(|app| {
            let root = app.path().app_data_dir()?;
            let storage = storage::LibraryStorage::open(&root, "Europe/Madrid")?;
            let map_packs = maps::MapPackService::for_workspace(&root);
            app.manage(map_packs);
            let runtime = library::LibraryRuntime::open(storage)?;
            let _ = runtime.storage.interrupt_active_coach_runs()?;
            let _ = runtime.enqueue_unindexed_originals()?;
            let pending_jobs = runtime.imports.pending_job_ids()?;
            let imports = runtime.imports.clone();
            let storage = runtime.storage.clone();
            let events = app.handle().clone();
            app.manage(runtime);
            for job_id in pending_jobs {
                let imports = imports.clone();
                let storage = storage.clone();
                let events = events.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    let result = imports.run_job(job_id, |progress| {
                        let _ = events.emit("fit-import-progress", progress);
                    });
                    if result.is_ok()
                        && let Ok(dataset_revision) = storage.dataset_revision()
                    {
                        let _ = events.emit(
                            "library-dataset-changed",
                            storage::DatasetRevisionEvent { dataset_revision },
                        );
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_info,
            question::ask_once,
            question::stop_question,
            nearby::stop_nearby,
            nearby::sync_nearby,
            workout::save_workout,
            execution::reviews::workout_execution,
            execution::history::workout_execution_history,
            execution::reviews::save_workout_execution,
            execution::reviews::preview_workout_intervals,
            performance::running_performance,
            performance::critical::critical_speed,
            seasons::training_history,
            year::training_year,
            year::save_training_card,
            review::training_review,
            insights::training_insights,
            atlas::route_atlas,
            atlas::save_course,
            inbox::workout_inbox,
            inbox::exercise_sessions,
            recording::phone_recording,
            commands::activities::activity_detail,
            commands::activities::list_activities,
            commands::activities::list_duplicate_candidates,
            commands::activities::resolve_duplicate,
            commands::activities::select_activity_source,
            commands::activities::update_activity_annotations,
            commands::backup::check_library_snapshot,
            commands::backup::create_encrypted_snapshot,
            commands::backup::restore_encrypted_snapshot,
            commands::backup::create_library_snapshot,
            commands::backup::export_library,
            commands::recovery::recovery_review,
            commands::recovery::save_recovery_entry,
            commands::recovery::delete_recovery_entry,
            commands::backup::restore_library_snapshot,
            commands::coach::accept_coach_proposal,
            commands::coach::cancel_coach_request,
            commands::coach::coach_config,
            commands::coach::coach_conversation_detail,
            commands::coach::coach_key_status,
            commands::coach::create_coach_conversation,
            commands::coach::delete_coach_conversation,
            commands::coach::delete_coach_key,
            commands::coach::list_coach_conversations,
            commands::coach::list_coach_proposals,
            commands::coach::reject_coach_proposal,
            commands::coach::rename_coach_conversation,
            commands::coach::save_coach_key,
            commands::coach::start_coach_request,
            commands::coach::test_coach_key,
            commands::coach::undo_coach_proposal,
            commands::coach::update_coach_consent,
            commands::coach_probe::cancel_coach_probe,
            commands::coach_probe::start_coach_probe,
            commands::credentials::coach_provider_key_status,
            commands::credentials::delete_coach_provider_key,
            commands::credentials::set_coach_provider_key,
            commands::imports::cancel_import_job,
            commands::imports::get_import_job,
            commands::imports::start_fit_import,
            commands::maps::activity_route,
            commands::maps::activity_terrain_profile,
            commands::maps::install_map_pack,
            commands::maps::map_pack_status,
            commands::maps::remove_map_pack,
            commands::metrics::activity_chart_data,
            commands::metrics::activity_metrics,
            commands::metrics::activity_segment_metrics,
            commands::metrics::clear_load_seed,
            commands::metrics::daily_series,
            commands::metrics::delete_profile_entry,
            commands::metrics::load_seed,
            commands::metrics::profile_history,
            commands::metrics::recent_activity_summary,
            commands::planner::apply_planner_batch,
            commands::planner::copy_plan,
            commands::planner::create_manual_activity,
            commands::planner::create_plan,
            commands::planner::create_plan_from_template,
            commands::planner::create_plan_template,
            commands::planner::delete_plan,
            commands::planner::link_plan_actual,
            commands::planner::planner_calendar,
            commands::planner::planning_context,
            commands::planner::reconcile_workout,
            commands::planner::replace_manual_with_fit,
            commands::planner::suggest_plan_actuals,
            commands::planner::undo_planner_mutation,
            commands::planner::unlink_plan_actual,
            commands::planner::update_plan,
            commands::planner::update_planning_context,
            commands::tracking::archive_goal,
            commands::tracking::archive_shoe,
            commands::tracking::assign_activity_shoe,
            commands::tracking::create_goal,
            commands::tracking::create_route_group,
            commands::tracking::create_saved_comparison,
            commands::tracking::create_shoe,
            commands::tracking::remove_activity,
            commands::tracking::restore_activity,
            commands::tracking::revise_goal,
            commands::tracking::set_default_shoe,
            commands::tracking::tracking_dashboard,
            commands::metrics::upsert_load_seed,
            commands::metrics::upsert_profile_entry,
            commands::opened_files::take_opened_fit_urls,
        ])
        .build(tauri::generate_context!())
        .expect("failed to build CorrePlatano")
        .run(|app, event| {
            #[cfg(mobile)]
            if let tauri::RunEvent::Opened { urls } = event {
                let inbox = app.state::<commands::opened_files::OpenedFitUrls>();
                inbox.push(urls.into_iter().map(|url| url.to_string()));
                app.emit("fit-opened", ())
                    .expect("failed to emit opened FIT notification");
            }

            #[cfg(not(mobile))]
            let _ = (app, event);
        });
}
