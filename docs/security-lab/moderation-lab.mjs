/* Five30 moderation authorization laboratory.
 * Not production middleware. All data is synthetic and held in a trusted server adapter.
 * Never put identity proofs, session assertions or private object references in the browser.
 */
const BLOCKING_REPORTS = new Set(["minor", "nonconsensual", "identity_mismatch"]);
const REPORT_CATEGORIES = new Set([...BLOCKING_REPORTS, "harassment", "other"]);
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
function isAdult(date, now) {
  if (typeof date !== "string" || !ISO_DAY.test(date)) return false;
  const dob = new Date(date + "T00:00:00Z");
  if (!Number.isFinite(dob.getTime()) || dob.toISOString().slice(0, 10) !== date) return false;
  const today = new Date(now);
  if (!Number.isFinite(today.getTime()) || dob > today) return false;
  let years = today.getUTCFullYear() - dob.getUTCFullYear();
  if (today.getUTCMonth() < dob.getUTCMonth() || (today.getUTCMonth() === dob.getUTCMonth() && today.getUTCDate() < dob.getUTCDate())) years--;
  return years >= 18;
}
function validIdentity(proof, personId, now) {
  return !!proof && proof.personId === personId && proof.provider === "didit-synthetic" &&
    proof.mode === "sandbox" && proof.status === "verified" && proof.ageDocumentVerified === true &&
    proof.faceMatched === true && proof.livenessPassed === true &&
    typeof proof.eventId === "string" && /^evidence-[a-z0-9-]+$/.test(proof.eventId) &&
    Number.isFinite(proof.verifiedAt) && proof.verifiedAt <= now &&
    Number.isFinite(proof.expiresAt) && now < proof.expiresAt && isAdult(proof.birthDate, now) &&
    proof.revokedAt == null;
}
function validConsent(consent, personId, item, now) {
  return !!consent && consent.personId === personId && consent.contentId === item.id &&
    consent.contentVersion === item.version && consent.assetDigest === item.assetDigest &&
    consent.scope === "publish-restricted" && consent.status === "granted" && consent.revokedAt == null &&
    typeof consent.receiptRef === "string" && /^consent-[a-z0-9-]+$/.test(consent.receiptRef) &&
    Number.isFinite(consent.signedAt) && consent.signedAt <= now &&
    Number.isFinite(consent.expiresAt) && now < consent.expiresAt;
}
function completeSafety(db, item, now) {
  if (!item || !item.creatorId || !item.assetDigest || !Number.isInteger(item.version) ||
      !Array.isArray(item.participantIds) || !item.participantIds.length ||
      item.participantIds.some(p => typeof p !== "string" || !p) ||
      new Set(item.participantIds).size !== item.participantIds.length) return false;
  if (!validIdentity(db.identities.get(item.creatorId), item.creatorId, now)) return false;
  return item.participantIds.every(personId =>
    validIdentity(db.identities.get(personId), personId, now) &&
    validConsent(db.consents.get(item.id + ":" + item.version + ":" + personId), personId, item, now)
  );
}
function authenticated(actor) { return !!actor && actor.authenticated === true && typeof actor.id === "string" && actor.id.length > 0; }
function moderator(actor) { return authenticated(actor) && actor.staffRole === "moderator" && actor.aal === "aal2"; }
function canView(db, item, actor, now) {
  if (!authenticated(actor) || !item || item.status !== "approved" ||
      !item.review || item.review.version !== item.version || item.review.assetDigest !== item.assetDigest ||
      item.review.allPersonsMatched !== true || !completeSafety(db, item, now) ||
      !validIdentity(db.identities.get(actor.id), actor.id, now)) return false;
  if (item.creatorId === actor.id) return true;
  const grant = db.entitlements.get(actor.id + ":" + item.id);
  return !!grant && grant.userId === actor.id && grant.contentId === item.id &&
    grant.status === "active" && Number.isFinite(grant.expiresAt) && now < grant.expiresAt;
}
function response(status, body) { return {status, headers: {"Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff"}, body}; }
const denied = () => response(404, {"error":"Not found"});
function createModerationLab(db, clock) {
  // The adapter resolves an authenticated actor from a server-verified session;
  // request.body.actor, identity, entitlement, role, age, proof and consent are never trusted.
  // Production must perform these policy checks and data retrieval in a serializable transaction.
  function audit(action, actorId, item, extra = {}) {
    db.audit.push({sequence: db.audit.length + 1, action, actorId, contentId: item?.id ?? null,
      contentVersion: item?.version ?? null, at: clock(), ...extra});
  }
  return function dispatch(request, actor = null) {
    const now = clock();
    const item = db.items.get(request.contentId);
    const body = request.body || {};
    switch (request.operation) {
      case "view":
        if (!canView(db, item, actor, now)) return denied();
        // No signed bearer URL or object path is returned. A production gateway
        // may stream under the same authorization, rechecking on each range/read.
        const asset = db.assets.get(item.assetRef);
        if (!asset || asset.digest !== item.assetDigest) return denied();
        return response(200, {content: asset.syntheticText});
      case "approve":
        if (!moderator(actor) || !item || item.status !== "pending_review" ||
            actor.id === item.creatorId || item.participantIds.includes(actor.id)) return denied();
        // A reviewer must explicitly match each depicted person to the verified
        // participant manifest. A client cannot change proof records or the manifest.
        if (body.allPersonsMatched !== true || body.version !== item.version ||
            body.assetDigest !== item.assetDigest || !completeSafety(db, item, now)) return response(409, {error:"Review incomplete"});
        item.status = "approved";
        item.review = {reviewerId: actor.id, at: now, version: item.version,
          assetDigest: item.assetDigest, allPersonsMatched: true};
        audit("approved", actor.id, item);
        return response(200, {status:"approved"});
      case "report":
        if (!REPORT_CATEGORIES.has(body.category)) return response(400,{error:"Invalid report"});
        // Accept valid report requests generically even if item is absent; no content-existence oracle.
        // Production adapter must rate-limit public reports and handle spam before forwarding.
        if (item) {
          db.reports.push({id: "report-" + (db.reports.length + 1), contentId:item.id, contentVersion:item.version,
            category:body.category, reporterId:authenticated(actor) ? actor.id : null, at:now, status:"open"});
          audit("report_received", authenticated(actor) ? actor.id : null, item, {category: body.category});
          if (BLOCKING_REPORTS.has(body.category) && item.status === "approved") {
            item.status = "quarantined";
            audit("quarantined_by_safety_report", null, item, {category:body.category});
          }
        }
        return response(202,{status:"received"});
      case "withdraw_consent": {
        if (!authenticated(actor) || !item || !item.participantIds.includes(actor.id)) return denied();
        const key = item.id + ":" + item.version + ":" + actor.id;
        const consent = db.consents.get(key);
        if (!consent || consent.personId !== actor.id) return denied();
        if (consent.revokedAt == null) {
          consent.revokedAt = now;
          consent.status = "revoked";
          item.status = "withdrawn";
          audit("consent_revoked_and_content_withdrawn", actor.id, item);
        }
        return response(200,{status:"withdrawn"});
      }
      case "withdraw_content":
        if (!authenticated(actor) || !item || (actor.id !== item.creatorId && !moderator(actor))) return denied();
        if (item.status !== "withdrawn") {
          item.status = "withdrawn";
          audit("content_withdrawn", actor.id, item);
        }
        return response(200,{status:"withdrawn"});
      default:
        return denied();
    }
  };
}
export {createModerationLab, isAdult, validIdentity, validConsent, completeSafety, canView};
