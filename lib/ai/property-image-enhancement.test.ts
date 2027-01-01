import assert from "node:assert/strict";
import test from "node:test";
import {
    generateEnhancedImage,
    generateEnhancedImageWithOpenAi,
    buildAnalysisPrompt,
    buildGenerationPrompt,
    buildReusablePromptContext,
    normalizeImageEnhancementAnalysis,
    parseJsonObjectFromModelText,
    resolveOpenAiImageOutputSize,
} from "@/lib/ai/property-image-enhancement";
import { resolveNeutralSceneContext } from "@/lib/ai/property-image-enhancement-prompt";
import { resolvePreferredPropertyImageEnhancementModel } from "@/lib/ai/property-image-enhancement-model-preferences";
import { buildPropertyImageModelCatalog, filterModelsForTask, getModelCapabilities } from "@/lib/ai/model-capabilities";
import type { ImageEnhancementAnalysis } from "@/lib/ai/property-image-enhancement-types";
import { mergePropertyImagePromptProfiles, parsePropertyImagePromptProfileUpsertsJson, resolvePromptProfileContext } from "@/lib/ai/property-image-prompt-profiles";
import {
    PROPERTY_IMAGE_ROOM_TYPE_PREDICTION_MIN_CONFIDENCE,
    PROPERTY_IMAGE_ROOM_TYPE_UNCLASSIFIED_KEY,
    resolvePropertyImageRoomType,
    toRoomTypeSelectValue,
} from "@/lib/ai/property-image-room-types";

test("normalizeImageEnhancementAnalysis falls back safely for malformed model output", () => {
    const malformed = {
        sceneSummary: "",
        detectedElements: "not-an-array",
        suggestedFixes: [{ label: "  ", description: "" }],
    } as any;

    const normalized = normalizeImageEnhancementAnalysis(malformed);

    assert.equal(typeof normalized.sceneSummary, "string");
    assert.equal(typeof normalized.sceneContext, "string");
    assert.ok(normalized.sceneSummary.length > 0);
    assert.deepEqual(normalized.detectedElements, []);
    assert.deepEqual(normalized.suggestedFixes, []);
});

test("normalizeImageEnhancementAnalysis keeps combined room classification output", () => {
    const normalized = normalizeImageEnhancementAnalysis({
        sceneSummary: "Living room with a sofa and balcony doors.",
        sceneContext: "Residential living room with seating, floor tiles, and balcony light.",
        suggestedRoomType: {
            key: "living_room",
            label: "Living Room",
            confidence: 0.88,
        },
        roomTypeCandidates: [
            { key: "living_room", label: "Living Room", confidence: 0.88 },
            { key: "dining_room", label: "Dining Room", confidence: 0.24 },
        ],
        detectedElements: [],
        suggestedFixes: [
            {
                id: "improve_lighting",
                label: "Improve lighting",
                description: "Balance the exposure.",
                impact: "high",
                defaultSelected: true,
                promptInstruction: "Improve lighting while preserving the natural scene.",
            },
        ],
        actionLogDraft: [],
    });

    assert.equal(normalized.suggestedRoomType?.key, "living_room");
    assert.equal(normalized.suggestedRoomType?.label, "Living Room");
    assert.equal(normalized.roomTypeCandidates?.[0]?.key, "living_room");
    assert.equal(normalized.roomTypeCandidates?.[1]?.key, "dining_room");
});

test("buildGenerationPrompt includes selected fixes and aggression constraints without leaking deselected fixes", () => {
    const analysis: ImageEnhancementAnalysis = {
        sceneSummary: "Living room shot with mild clutter and flat lighting.",
        sceneContext: "Balance exposure, remove structure clutter, and improve the room carefully.",
        detectedElements: [],
        suggestedFixes: [
            {
                id: "declutter_floor",
                label: "Declutter floor",
                description: "Remove loose objects from floor area.",
                impact: "medium",
                defaultSelected: true,
                promptInstruction: "Remove loose clutter from the floor.",
            },
            {
                id: "balance_exposure",
                label: "Balance exposure",
                description: "Improve shadow/highlight balance.",
                impact: "high",
                defaultSelected: true,
                promptInstruction: "Balance exposure and recover highlights and shadows.",
            },
            {
                id: "remove_structure",
                label: "Remove structure",
                description: "Remove structural clutter.",
                impact: "high",
                defaultSelected: false,
                promptInstruction: "Remove the visible structure near the window.",
            },
        ],
        actionLogDraft: [],
    };

    const prompt = buildGenerationPrompt({
        analysis,
        selectedFixIds: ["balance_exposure"],
        removedDetectedElementIds: [],
        aggression: "balanced",
        userInstructions: "Remove the people reflected in the window if present.",
    });

    assert.match(prompt, /Balanced mode:/);
    assert.match(prompt, /Balance exposure and recover highlights and shadows\./);
    assert.doesNotMatch(prompt, /Remove loose clutter from the floor\./);
    assert.doesNotMatch(prompt, /Remove the visible structure near the window\./);
    assert.doesNotMatch(prompt, /remove structure/i);
    assert.match(prompt, /Remove the people reflected in the window if present\./);
    assert.match(prompt, /preserv.*scene identity/i);
});

test("buildGenerationPrompt composes output intent into the same image request", () => {
    const analysis: ImageEnhancementAnalysis = {
        sceneSummary: "Exterior pool terrace with flat light.",
        sceneContext: "Pool terrace with paving, garden edge, and sky.",
        detectedElements: [],
        suggestedFixes: [],
        actionLogDraft: [],
    };

    const prompt = buildGenerationPrompt({
        analysis,
        selectedFixIds: [],
        removedDetectedElementIds: [],
        aggression: "balanced",
        outputIntent: {
            aspectRatio: "16:9",
            aspectRatioStrategy: "expand",
            upscaleFactor: "2x",
            quality: "high",
        },
    });

    assert.match(prompt, /Output requirements:/);
    assert.match(prompt, /Output aspect ratio: 16:9/i);
    assert.match(prompt, /Expand\/outpaint edges naturally/i);
    assert.match(prompt, /Upscale\/detail recovery target: 2x/i);
    assert.match(prompt, /Use high quality output/i);
});

test("resolveOpenAiImageOutputSize maps output intent ratios to supported edit sizes", () => {
    assert.equal(resolveOpenAiImageOutputSize({ aspectRatio: "1:1" }), "1024x1024");
    assert.equal(resolveOpenAiImageOutputSize({ aspectRatio: "16:9" }), "1536x1024");
    assert.equal(resolveOpenAiImageOutputSize({ aspectRatio: "9:16" }), "1024x1536");
    assert.equal(resolveOpenAiImageOutputSize({ aspectRatio: "custom", customAspectRatio: "5:4" }), "auto");
    assert.equal(resolveOpenAiImageOutputSize({ aspectRatio: "original", upscaleFactor: "2x" }), "auto");
});

test("buildAnalysisPrompt includes operator override instructions when provided", () => {
    const prompt = buildAnalysisPrompt({
        userInstructions: "Look for people near the pool and propose removing them.",
    });

    assert.match(prompt, /operator-reported issues/i);
    assert.match(prompt, /Look for people near the pool and propose removing them\./);
    assert.match(prompt, /sceneContext/);
});

test("buildReusablePromptContext stays concise and excludes legacy nesting markers", () => {
    const analysis: ImageEnhancementAnalysis = {
        sceneSummary: "Pool terrace photo with two loungers and some background clutter.",
        sceneContext: "Pool terrace scene with loungers, paving, and natural daylight.",
        detectedElements: [
            {
                id: "person_poolside",
                label: "Person near pool",
                category: "person",
                severity: "medium",
                confidence: 0.91,
            },
        ],
        suggestedFixes: [
            {
                id: "remove_people",
                label: "Remove people",
                description: "Remove casual bystanders from the terrace.",
                impact: "high",
                defaultSelected: true,
                promptInstruction: "Remove the people from the terrace and reconstruct the background naturally.",
            },
        ],
        actionLogDraft: [],
    };

    const prompt = buildReusablePromptContext({
        analysis,
        selectedFixIds: ["remove_people"],
        removedDetectedElementIds: ["person_poolside"],
        aggression: "balanced",
        userInstructions: "Keep the loungers exactly where they are.",
    });

    assert.match(prompt, /Reusable enhancement context/i);
    assert.match(prompt, /Keep the loungers exactly where they are\./);
    assert.match(prompt, /Person near pool/i);
    assert.doesNotMatch(prompt, /Legacy prompt reference:/);
});

test("resolveNeutralSceneContext falls back to scene summary when analyzer context embeds fix instructions", () => {
    const analysis: ImageEnhancementAnalysis = {
        sceneSummary: "Neutral room summary.",
        sceneContext: "Balance exposure and remove the visible structure near the window.",
        detectedElements: [],
        suggestedFixes: [
            {
                id: "balance_exposure",
                label: "Balance exposure",
                description: "Improve exposure.",
                impact: "high",
                defaultSelected: true,
                promptInstruction: "Balance exposure and recover highlights.",
            },
            {
                id: "remove_structure",
                label: "Remove structure",
                description: "Remove structure.",
                impact: "high",
                defaultSelected: false,
                promptInstruction: "Remove the visible structure near the window.",
            },
        ],
        actionLogDraft: [],
    };

    assert.equal(resolveNeutralSceneContext(analysis), "Neutral room summary.");
});

test("buildPropertyImageModelCatalog separates analysis and generation models", () => {
    const catalog = buildPropertyImageModelCatalog([
        { value: "gemini-2.5-flash", label: "Gemini 2.5 Flash" },
        { value: "gemini-2.5-pro", label: "Gemini 2.5 Pro" },
        { value: "gemini-3.1-flash-lite-image", label: "Gemini 3.1 Flash-Lite Image (Nano Banana 2 Lite)" },
        { value: "gemini-3.1-flash-image", label: "Gemini 3.1 Flash Image (Nano Banana 2)" },
        { value: "gemini-3-pro-image", label: "Gemini 3 Pro Image (Nano Banana Pro)" },
    ], {
        general: "gemini-2.5-flash",
        extraction: "gemini-2.5-pro",
        design: "gemini-3-pro-image",
        imageGeneration: "gemini-3.1-flash-lite-image",
    });

    assert.deepEqual(
        catalog.analysisModels.map((model) => model.value),
        ["gemini-2.5-flash", "gemini-2.5-pro"]
    );
    assert.deepEqual(
        catalog.generationModels.map((model) => model.value),
        ["gemini-3.1-flash-lite-image", "gemini-3.1-flash-image", "gemini-3-pro-image"]
    );
    assert.equal(catalog.defaults.analysis, "gemini-2.5-pro");
    assert.equal(catalog.defaults.generation, "gemini-3.1-flash-lite-image");
});

test("buildPropertyImageModelCatalog falls back when design default is not image-capable", () => {
    const catalog = buildPropertyImageModelCatalog([
        { value: "gemini-2.5-flash", label: "Gemini 2.5 Flash" },
        { value: "gemini-3.1-flash-lite-image", label: "Gemini 3.1 Flash-Lite Image (Nano Banana 2 Lite)" },
        { value: "gemini-2.5-flash-image", label: "Gemini 2.5 Flash Image (Nano Banana Legacy)" },
    ], {
        general: "gemini-2.5-flash",
        extraction: "gemini-2.5-flash",
        design: "gemini-2.5-flash",
    });

    assert.equal(catalog.defaults.analysis, "gemini-2.5-flash");
    assert.equal(catalog.defaults.generation, "gemini-3.1-flash-lite-image");
});

test("model capability registry keeps text providers out of audio and image tasks", () => {
    const models = [
        { value: "openai:gpt-4o-mini", label: "OpenAI GPT-4o Mini" },
        { value: "chatgpt_subscription:gpt-5.4-mini", label: "ChatGPT Subscription GPT-5.4 Mini" },
        { value: "chatgpt_subscription:gpt-image-2", label: "ChatGPT Subscription GPT Image 2" },
        { value: "gemini-2.5-flash", label: "Gemini 2.5 Flash" },
        { value: "gemini-3.1-flash-lite-image", label: "Gemini 3.1 Flash-Lite Image" },
        { value: "gemini-2.5-flash-image", label: "Gemini 2.5 Flash Image" },
    ];

    assert.deepEqual(
        filterModelsForTask(models, "conversation.draft").map((model) => model.value),
        ["openai:gpt-4o-mini", "gemini-2.5-flash"]
    );
    assert.deepEqual(
        filterModelsForTask(models, "audio.transcription").map((model) => model.value),
        ["gemini-2.5-flash"]
    );
    assert.deepEqual(
        filterModelsForTask(models, "property.image.generation").map((model) => model.value),
        ["gemini-3.1-flash-lite-image", "gemini-2.5-flash-image"]
    );
    assert.deepEqual(
        filterModelsForTask(models, "property.image.analysis").map((model) => model.value),
        ["gemini-2.5-flash"]
    );
});

test("model capability registry describes provider capabilities", () => {
    assert.deepEqual(getModelCapabilities({ value: "openai:gpt-4o-mini" }), ["text", "json", "vision", "streaming"]);
    assert.deepEqual(getModelCapabilities({ value: "chatgpt_subscription:gpt-5.4-mini" }), [], "a bare subscription id has no account evidence");
    assert.equal(getModelCapabilities({ value: "openai:gpt-image-2" }).includes("imageGeneration"), true);
    assert.equal(getModelCapabilities({ value: "chatgpt_subscription:gpt-image-2" }).includes("imageGeneration"), false);
    assert.equal(getModelCapabilities({ value: "gemini-2.5-flash" }).includes("audioInput"), true);
    assert.equal(getModelCapabilities({ value: "gemini-3.1-flash-lite-image" }).includes("imageGeneration"), true);
    assert.equal(getModelCapabilities({ value: "gemini-2.5-flash-image" }).includes("imageGeneration"), true);
});

test("model capability registry does not treat Imagen ids as active property image models", () => {
    const catalog = buildPropertyImageModelCatalog([
        { value: "imagen-4.0-generate-preview-06-06", label: "Imagen 4 Preview" },
        { value: "gemini-3.1-flash-image", label: "Gemini 3.1 Flash Image" },
    ]);

    assert.deepEqual(catalog.generationModels.map((model) => model.value), ["gemini-3.1-flash-image"]);
});

test("parseJsonObjectFromModelText extracts JSON from fenced output", () => {
    const raw = "```json\n{\"sceneSummary\":\"ok\"}\n```";
    const parsed = parseJsonObjectFromModelText(raw);
    assert.ok(parsed);
    assert.equal(parsed?.sceneSummary, "ok");
});

test("resolvePreferredPropertyImageEnhancementModel uses the saved model when the user has made no new choice", () => {
    const resolved = resolvePreferredPropertyImageEnhancementModel({
        allowedValues: ["gemini-2.5-flash-image", "gemini-3-pro-image-preview"],
        currentValue: "",
        persistedValue: "gemini-2.5-flash-image",
        defaultValue: "gemini-3-pro-image-preview",
        fallbackValue: "gemini-3-pro-image-preview",
    });

    assert.equal(resolved, "gemini-2.5-flash-image");
});

test("resolvePreferredPropertyImageEnhancementModel blocks a retired choice even if a different paid model is listed", () => {
    const resolved = resolvePreferredPropertyImageEnhancementModel({
        allowedValues: ["gemini-2.5-flash-image"],
        currentValue: "",
        persistedValue: "gemini-3-pro-image-preview",
        defaultValue: "gemini-2.5-flash",
        fallbackValue: "gemini-2.5-flash-image",
    });

    assert.equal(resolved, "");
});

test("resolvePropertyImageRoomType normalizes preset and custom room types", () => {
    const preset = resolvePropertyImageRoomType({
        key: "kitchen",
        confidence: 0.89,
    });
    assert.equal(preset.key, "kitchen");
    assert.equal(preset.label, "Kitchen");
    assert.equal(toRoomTypeSelectValue(preset.key), "kitchen");

    const custom = resolvePropertyImageRoomType({
        key: "custom",
        label: "Outdoor Back Patio",
        confidence: 0.71,
    });
    assert.equal(custom.key, "outdoor_back_patio");
    assert.equal(custom.label, "Outdoor Back Patio");
    assert.equal(toRoomTypeSelectValue(custom.key), "__custom__");
});

test("low-confidence room type fallback defaults to unclassified", () => {
    const predicted = resolvePropertyImageRoomType({
        key: "living_room",
        confidence: 0.32,
    });

    const finalType = Number(predicted.confidence || 0) >= PROPERTY_IMAGE_ROOM_TYPE_PREDICTION_MIN_CONFIDENCE
        ? predicted
        : resolvePropertyImageRoomType();

    assert.equal(finalType.key, PROPERTY_IMAGE_ROOM_TYPE_UNCLASSIFIED_KEY);
    assert.equal(finalType.label, "Unclassified");
});

test("mergePropertyImagePromptProfiles applies staged override by room type key", () => {
    const merged = mergePropertyImagePromptProfiles({
        existingProfiles: [
            {
                roomTypeKey: "kitchen",
                roomTypeLabel: "Kitchen",
                promptContext: "Old kitchen prompt",
            },
            {
                roomTypeKey: "living_room",
                roomTypeLabel: "Living Room",
                promptContext: "Living room prompt",
            },
        ],
        stagedUpserts: [
            {
                roomTypeKey: "kitchen",
                roomTypeLabel: "Kitchen",
                promptContext: "New kitchen prompt",
            },
        ],
    });

    const kitchenPrompt = resolvePromptProfileContext({
        profiles: merged,
        roomTypeKey: "kitchen",
    });
    const livingPrompt = resolvePromptProfileContext({
        profiles: merged,
        roomTypeKey: "living_room",
    });

    assert.equal(kitchenPrompt, "New kitchen prompt");
    assert.equal(livingPrompt, "Living room prompt");
});

test("parsePropertyImagePromptProfileUpsertsJson rejects malformed rows and keeps valid upserts", () => {
    const parsed = parsePropertyImagePromptProfileUpsertsJson(JSON.stringify([
        {
            roomTypeKey: "garage",
            roomTypeLabel: "Garage",
            promptContext: "Keep concrete texture and natural shadows.",
        },
        {
            roomTypeKey: "",
            roomTypeLabel: "",
            promptContext: "",
        },
    ]));

    assert.equal(parsed.length, 1);
    assert.equal(parsed[0]?.roomTypeKey, "garage");
});

test("image edit requests send the admitted model and image to the matching adapter", async t => {
    const input = {
        apiKey: "fixture", sourceImageBase64: "YQ==", sourceImageMimeType: "image/png",
        analysis: normalizeImageEnhancementAnalysis({}), selectedFixIds: [], aggression: "balanced" as const,
    };
    const requests: string[] = [];
    t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
        requests.push(url);
        if (init.body instanceof FormData) {
            assert.equal(init.body.get("model"), "gpt-image-2");
            assert.equal(init.body.has("image"), true);
            assert.equal(init.body.has("reasoning"), false);
            return Response.json({ data: [{ b64_json: "YQ==" }] });
        }
        const body = JSON.parse(String(init.body));
        assert.equal(body.contents[0].parts[1].inline_data.data, "YQ==");
        assert.ok(body.generationConfig.responseModalities.includes("IMAGE"));
        assert.equal(body.generationConfig.thinkingConfig, undefined);
        return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: "YQ==" } }] } }] });
    });
    await generateEnhancedImage({ ...input, model: "gemini-2.5-flash-image" });
    await generateEnhancedImageWithOpenAi({ ...input, model: "openai:gpt-image-2" });
    await assert.rejects(generateEnhancedImage({ ...input, model: "gemini-2.5-pro" }), /compatible/);
    await assert.rejects(generateEnhancedImageWithOpenAi({ ...input, model: "openai:gpt-4o-mini" }), /compatible/);
    assert.equal(requests.length, 2);
    assert.match(requests[0], /models\/gemini-2.5-flash-image:generateContent/);
    assert.match(requests[1], /images\/edits$/);
});
