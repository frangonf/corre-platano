use super::{
    LibraryStorage, PlannerInverse, StorageError, bump_dataset_revision, now_utc,
    validate_idempotency_key,
};
use rusqlite::{OptionalExtension, Transaction, params};
use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReconcileWorkout {
    pub manual_id: String,
    pub manual_revision: i64,
    pub recorded_id: String,
    pub recorded_revision: i64,
    pub calendar_revision: i64,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
pub(crate) struct SplitWorkout {
    manual_id: String,
    recorded_id: String,
    dataset_revision: i64,
    calendar_revision: i64,
    added_note: bool,
    added_effort: bool,
    added_shoe: bool,
    moved_link: bool,
}

fn transfer_link(tx: &Transaction<'_>, from: &str, to: &str, now: i64) -> Result<(), StorageError> {
    let count = tx.execute(
        "UPDATE plans SET row_revision=row_revision+1, updated_at_utc=?1
         WHERE id=(SELECT plan_id FROM plan_actual_links WHERE activity_id=?2) AND deleted=0",
        params![now, from],
    )?;
    if count != 1 {
        return Err(StorageError::new("plan link changed"));
    }
    // Carry the manual entry's original prescription through reconciliation.
    tx.execute(
        "INSERT INTO execution_prescriptions(plan_id,activity_id,sport,blocks_json,structure_key,snapshot_at_link,lineage_json)
         SELECT p.plan_id,?1,p.sport,p.blocks_json,p.structure_key,p.snapshot_at_link,p.lineage_json
         FROM execution_prescriptions p JOIN plan_actual_links l USING(plan_id,activity_id)
         WHERE p.activity_id=?2 ON CONFLICT(plan_id,activity_id) DO NOTHING",
        params![to,from],
    )?;
    tx.execute(
        "UPDATE plan_actual_links SET activity_id=?1 WHERE activity_id=?2",
        params![to, from],
    )?;
    Ok(())
}

impl LibraryStorage {
    /// A user-confirmed match keeps the imported record and its original file.
    pub fn reconcile_workout(
        &self,
        input: &ReconcileWorkout,
        key: &str,
    ) -> Result<i64, StorageError> {
        let key = validate_idempotency_key(key)?;
        let request = serde_json::to_string(input).map_err(|e| StorageError::new(e.to_string()))?;
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let tx = connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if let Some((stored,response))=tx.query_row(
            "SELECT request_json, response_json FROM planner_idempotency WHERE idempotency_key=?1 AND operation='reconcileWorkout'",
            [key], |r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).optional()? {
            if stored!=request {return Err(StorageError::new("different reconciliation request"));}
            return serde_json::from_str(&response).map_err(|e|StorageError::new(e.to_string()));
        }
        let now = now_utc();
        let changed=tx.execute("UPDATE calendar_state SET calendar_revision=calendar_revision+1, updated_at_utc=?1 WHERE singleton=1 AND calendar_revision=?2",
            params![now,input.calendar_revision])?;
        if changed != 1 {
            return Err(StorageError::new("calendar changed since it was loaded"));
        }
        let (added_note, added_effort, added_shoe, moved_link) = tx
            .query_row(
                &format!(
                    "WITH journal AS ({})
              SELECT f.note IS NULL AND m.note IS NOT NULL,
                     f.session_rpe IS NULL AND m.session_rpe IS NOT NULL,
                     shoe.shoe_id IS NULL AND m.shoe_id IS NOT NULL,
                     ml.plan_id IS NOT NULL
              FROM journal f
              JOIN activities a ON a.id=f.activity_id
              JOIN manual_activities m ON m.sport=f.sport AND m.local_date=f.local_date
              LEFT JOIN activity_shoes shoe ON shoe.activity_id=a.id
              LEFT JOIN plan_actual_links ml ON ml.activity_id=m.id
              LEFT JOIN plan_actual_links fl ON fl.activity_id=a.id
              WHERE f.origin!='manual' AND a.id=?1 AND a.row_revision=?2
                AND m.id=?3 AND m.row_revision=?4 AND m.removed=0 AND m.replaced=0
                AND (m.note IS NULL OR f.note IS NULL OR m.note=f.note)
                AND (m.session_rpe IS NULL OR f.session_rpe IS NULL OR m.session_rpe=f.session_rpe)
                AND (m.shoe_id IS NULL OR shoe.shoe_id IS NULL OR shoe.shoe_id=m.shoe_id)
                AND (ml.plan_id IS NULL OR fl.plan_id IS NULL)",
                    crate::storage::activities::TRAINING_SESSIONS
                ),
                params![
                    input.recorded_id,
                    input.recorded_revision,
                    input.manual_id,
                    input.manual_revision
                ],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?
            .ok_or_else(|| StorageError::new("workouts changed or have conflicting details"))?;
        tx.execute(
            "UPDATE activities SET
          note=COALESCE(note,(SELECT note FROM manual_activities WHERE id=?1)),
          session_rpe=COALESCE(session_rpe,(SELECT session_rpe FROM manual_activities WHERE id=?1)),
          row_revision=row_revision+1, updated_at_utc=?2 WHERE id=?3",
            params![input.manual_id, now, input.recorded_id],
        )?;
        if added_shoe {
            tx.execute("INSERT INTO activity_shoes(activity_id,shoe_id,assigned_at_utc) SELECT ?1,shoe_id,?2 FROM manual_activities WHERE id=?3",
            params![input.recorded_id,now,input.manual_id])?;
        }
        if moved_link {
            transfer_link(&tx, &input.manual_id, &input.recorded_id, now)?;
        }
        tx.execute("UPDATE manual_activities SET replaced=1,row_revision=row_revision+1,updated_at_utc=?1 WHERE id=?2",params![now,input.manual_id])?;
        let calendar_revision = input.calendar_revision + 1;
        let inverse = PlannerInverse::SplitWorkout {
            split: SplitWorkout {
                manual_id: input.manual_id.clone(),
                recorded_id: input.recorded_id.clone(),
                calendar_revision,
                dataset_revision: bump_dataset_revision(&tx, now)?,
                added_note,
                added_effort,
                added_shoe,
                moved_link,
            },
        };
        let inverse_json =
            serde_json::to_string(&inverse).map_err(|e| StorageError::new(e.to_string()))?;
        tx.execute("INSERT INTO planner_idempotency(idempotency_key,operation,request_json,response_json,inverse_json,created_at_utc)
            VALUES(?1,'reconcileWorkout',?2,?3,?4,?5)",params![key,request,calendar_revision.to_string(),inverse_json,now])?;
        tx.commit()?;
        Ok(calendar_revision)
    }
}

impl SplitWorkout {
    pub(super) fn restore(
        self,
        tx: &Transaction<'_>,
        revision: i64,
        now: i64,
    ) -> Result<(), StorageError> {
        // Never undo across an edit to the journal, shoe assignment or plan links.
        let dataset: i64 = tx.query_row(
            "SELECT dataset_revision FROM workspace_state WHERE singleton=1",
            [],
            |r| r.get(0),
        )?;
        if revision != self.calendar_revision || dataset != self.dataset_revision {
            return Err(StorageError::new("workout changed after reconciliation"));
        }
        if self.moved_link {
            transfer_link(tx, &self.recorded_id, &self.manual_id, now)?;
        }
        if self.added_shoe {
            tx.execute(
                "DELETE FROM activity_shoes WHERE activity_id=?1",
                [&self.recorded_id],
            )?;
        }
        let recorded=tx.execute("UPDATE activities SET note=CASE WHEN ?1 THEN NULL ELSE note END,
           session_rpe=CASE WHEN ?2 THEN NULL ELSE session_rpe END,row_revision=row_revision+1,updated_at_utc=?3 WHERE id=?4",
           params![self.added_note,self.added_effort,now,self.recorded_id])?;
        let manual = tx.execute(
            "UPDATE manual_activities SET replaced=0,row_revision=row_revision+1,updated_at_utc=?1
            WHERE id=?2 AND removed=0 AND replaced=1",
            params![now, self.manual_id],
        )?;
        if manual != 1 || recorded != 1 {
            return Err(StorageError::new("workout no longer available"));
        }
        Ok(())
    }
}
