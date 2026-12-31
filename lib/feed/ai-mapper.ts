
import { callLLM } from "@/lib/ai/llm";

export interface FeedMappingConfig {
    rootPath?: string; // Path to the array of items (e.g. "listings.listing")
    fields: {
        externalId: string;
        title: string;
        description: string;
        price: string;
        currency: string;
        images: string; // Path to image array or single image
        // Address checks
        city?: string;
        country?: string;
        addressLine1?: string;
        // Details
        bedrooms?: string;
        bathrooms?: string;
        areaSqm?: string;
    };
}


export class AiFeedMapper {
    static async analyzeFeedStructure(xmlSnippet: string, locationId: string): Promise<FeedMappingConfig> {
        console.log(`[AiFeedMapper] Analyzing XML snippet length: ${xmlSnippet.length} chars`);

        const prompt = `
      You are an expert XML parser and Real Estate data specialist. 
      Analyze the following XML snippet from a property feed and suggest a mapping configuration to extract standard real estate data.
      
      The target output structure is a JSON object with JSON paths (dot notation) to the relevant fields. 
      For example:
      - "item.price"
      - "properties.property.details.bedrooms"
      - "listings.listing.images.image" (if it's a list, point to the list itself or the repeated tag)
      
      XML Snippet:
      \`\`\`xml
      ${xmlSnippet.slice(0, 10000)} 
      \`\`\`
      
      Return ONLY valid JSON corresponding to the following interface:
      {
        "rootPath": "path.to.the.list.of.items",
        "fields": {
          "externalId": "path.to.unique.id",
          "title": "path.to.title",
          "description": "path.to.description",
          "price": "path.to.price",
          "currency": "path.to.currency",
          "images": "path.to.image.list",
          "city": "path.to.city",
          "country": "path.to.country",
          "bedrooms": "path.to.bedrooms",
          "bathrooms": "path.to.bathrooms",
          "areaSqm": "path.to.area"
        }
      }
      
      If a field is not found, leave it as empty string or null.
      For "rootPath", find the repeating element that represents a single property listing. 
      Result must be valid JSON, no markdown formatting.
    `;

        try {
            let text = await callLLM(null, prompt, undefined, { locationId, operation: "crm_extraction", jsonMode: true });

            // Cleanup markdown if present
            text = text.replace(/```json/g, "").replace(/```/g, "").trim();

            const mapping = JSON.parse(text);

            return mapping as FeedMappingConfig;
        } catch (error) {
            console.error("[AiFeedMapper] Analysis failed:", error);
            // Fallback or throw
            throw new Error("Failed to analyze feed structure.");
        }
    }
}
