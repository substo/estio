import assert from "node:assert/strict";
import test from "node:test";
import {
    feedSyncLabel, formatPropertyPrice, humanFieldName, propertyGoalLabel, propertyPublicationLabel,
    propertyRoomsLabel, propertySourceLabel, propertyStatusLabel, propertyStatusTone,
} from "./property-labels";
import { prospectingReviewLabel, sellerTypeLabel } from "../leads/prospecting-status";

test("property codes become plain words", () => {
    assert.equal(propertyStatusLabel("ACTIVE"), "Available");
    assert.equal(propertyStatusLabel("Reserved"), "Under offer");
    assert.equal(propertyStatusLabel(undefined), "Not set");
    assert.equal(propertyPublicationLabel("PENDING"), "Needs review");
    assert.equal(propertyPublicationLabel("Unlisted"), "Hidden");
    assert.equal(propertyGoalLabel("SALE"), "For sale");
    assert.equal(propertyGoalLabel("For Rent"), "For rent");
    assert.equal(propertySourceLabel("FEED"), "XML feed");
    assert.equal(propertySourceLabel("ESTIO"), "Added by hand");
    assert.equal(feedSyncLabel("UNCHANGED"), "No change");
    assert.equal(feedSyncLabel(null), "Not checked");
});

test("only available and withdrawn get a tone", () => {
    assert.equal(propertyStatusTone("ACTIVE"), "ok");
    assert.equal(propertyStatusTone("WITHDRAWN"), "warn");
    assert.equal(propertyStatusTone("SOLD"), "plain");
});

test("prices, rooms and field names", () => {
    assert.equal(formatPropertyPrice(0, "EUR"), "Price on request");
    assert.equal(formatPropertyPrice(250000, "EUR"), "€250,000");
    assert.equal(formatPropertyPrice(1200, "EUR", "For Rent"), "€1,200 / month");
    assert.equal(propertyRoomsLabel(3, 1), "3 beds · 1 bath");
    assert.equal(propertyRoomsLabel(0, null), "");
    assert.equal(humanFieldName("propertyLocation"), "Property location");
    assert.equal(humanFieldName("price_eur"), "Price eur");
});

test("prospecting words", () => {
    assert.equal(prospectingReviewLabel("processed"), "Processed");
    assert.equal(prospectingReviewLabel("accepted"), "Accepted");
    assert.equal(sellerTypeLabel("private"), "Private seller");
    assert.equal(sellerTypeLabel(null), "Unknown");
});
