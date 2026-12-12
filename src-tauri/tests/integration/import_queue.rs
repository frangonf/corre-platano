use corre_platano_lib::{
    import::queue::{ImportJobStatus, ImportQueue},
    storage::LibraryStorage,
};

const BASELINE_FIT: &[u8] = include_bytes!("../fixtures/synthetic-activity.fit");

#[test]
fn persists_and_runs_a_batch_with_per_file_progress() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage =
        LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open library storage");
    let queue = ImportQueue::new(storage.clone());
    let job = queue
        .enqueue_bytes(vec![
            ("baseline.fit".to_string(), BASELINE_FIT.to_vec()),
            ("duplicate.fit".to_string(), BASELINE_FIT.to_vec()),
        ])
        .expect("enqueue batch");
    assert_eq!(job.status, ImportJobStatus::Queued);

    let mut events = Vec::new();
    queue
        .run_job(job.id, |event| events.push(event))
        .expect("run batch");

    let completed = queue.job(job.id).expect("load job").expect("job exists");
    assert_eq!(completed.status, ImportJobStatus::Completed);
    assert_eq!(completed.items.len(), 2);
    assert_eq!(completed.items[0].status, "imported");
    assert_eq!(completed.items[1].status, "exactDuplicate");
    assert_eq!(completed.completed_files, 2);
    let saved = storage.list_activities().expect("list activities");
    assert_eq!(saved.len(), 1);
    assert_eq!(completed.items[0].activity_ids, [saved[0].id.clone()]);
    assert_eq!(
        completed.items[1].activity_ids,
        completed.items[0].activity_ids
    );
    assert!(job.items[0].activity_ids.is_empty());
    assert!(events.iter().any(|event| event.stage == "decoding"));
    assert!(events.iter().any(|event| event.stage == "completed"));
}

#[test]
fn cancellation_cleans_staging_without_committing_the_active_file() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage =
        LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open library storage");
    let queue = ImportQueue::new(storage.clone());
    let job = queue
        .enqueue_bytes(vec![("baseline.fit".to_string(), BASELINE_FIT.to_vec())])
        .expect("enqueue batch");

    queue.cancel(job.id).expect("request cancellation");
    queue.run_job(job.id, |_| {}).expect("finish cancellation");

    let cancelled = queue.job(job.id).expect("load job").expect("job exists");
    assert_eq!(cancelled.status, ImportJobStatus::Cancelled);
    assert_eq!(cancelled.items[0].status, "cancelled");
    assert_eq!(storage.dataset_revision().expect("dataset revision"), 0);
    assert!(
        storage
            .list_activities()
            .expect("list activities")
            .is_empty()
    );
    assert_eq!(
        std::fs::read_dir(storage.staging_path())
            .expect("read staging")
            .count(),
        0
    );
}

#[test]
fn cancellation_after_work_starts_prevents_the_file_commit() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage =
        LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open library storage");
    let queue = ImportQueue::new(storage.clone());
    let job = queue
        .enqueue_bytes(vec![("baseline.fit".to_string(), BASELINE_FIT.to_vec())])
        .expect("enqueue batch");
    let cancelling_queue = queue.clone();

    queue
        .run_job(job.id, |event| {
            if event.stage == "decoding" {
                cancelling_queue.cancel(job.id).expect("cancel running job");
            }
        })
        .expect("finish cancellation");

    assert_eq!(
        queue
            .job(job.id)
            .expect("load job")
            .expect("job exists")
            .status,
        ImportJobStatus::Cancelled
    );
    assert!(
        storage
            .list_activities()
            .expect("list activities")
            .is_empty()
    );
}

#[test]
fn recovers_an_interrupted_file_after_process_restart() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage =
        LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open library storage");
    let queue = ImportQueue::new(storage.clone());
    let job = queue
        .enqueue_bytes(vec![("baseline.fit".to_string(), BASELINE_FIT.to_vec())])
        .expect("enqueue batch");
    let interrupted = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _ = queue.run_job(job.id, |event| {
            if event.stage == "decoding" {
                panic!("simulated process interruption");
            }
        });
    }));
    assert!(interrupted.is_err());
    drop(queue);
    drop(storage);

    let reopened =
        LibraryStorage::open(directory.path(), "Europe/Madrid").expect("reopen library storage");
    let recovered_queue = ImportQueue::new(reopened.clone());
    recovered_queue
        .recover_interrupted()
        .expect("recover interrupted jobs");
    assert_eq!(
        recovered_queue
            .job(job.id)
            .expect("load job")
            .expect("job exists")
            .status,
        ImportJobStatus::Queued
    );
    assert_eq!(
        recovered_queue
            .pending_job_ids()
            .expect("list restartable jobs"),
        vec![job.id]
    );

    recovered_queue.run_job(job.id, |_| {}).expect("retry job");

    assert_eq!(
        recovered_queue
            .job(job.id)
            .expect("load job")
            .expect("job exists")
            .status,
        ImportJobStatus::Completed
    );
    assert_eq!(
        reopened.list_activities().expect("list activities").len(),
        1
    );
}
