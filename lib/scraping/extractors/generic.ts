import { RawListing } from '../listing-scraper';
import { callLLM } from '@/lib/ai/llm';

export async function extractGenericAI(content: string, url: string, customInstructions: string, locationId: string): Promise<RawListing[]> {
    console.log(`[GenericAIExtractor] Processing with AI extraction...`);

    // Strip HTML to reduce token footprint massively
    // Simple regex strip (cheerio is better but regex is faster for AI text prep)
    const strippedContent = content.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '') // remove styles
                                   .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '') // remove scripts
                                   .replace(/<[^>]+>/g, ' ')                        // remove tags
                                   .replace(/\s+/g, ' ')                            // collapse whitespace
                                   .substring(0, 50000);                            // Truncate to avoid massive payloads

    const systemPrompt = `
You are a Real Estate Data Extraction System.
I will provide you with the raw text of a property listing webpage.
Your job is to identify property listings on this page. If it is a search results page, there may be multiple. If it's a detail page, there is one.

Return ONLY a JSON object with a listings array matching this exact schema:
{ "listings": [
  {
    "externalId": "String (Unique ID from the page if visible, otherwise generate one)",
    "title": "String",
    "description": "String (Short summary)",
    "price": Number (integer),
    "currency": "String (EUR, USD, GBP)",
    "location": "String",
    "propertyType": "String",
    "listingType": "String (sale or rent)",
    "ownerName": "String (if found)",
    "ownerPhone": "String (if found)",
    "ownerEmail": "String (if found)"
  }
] }

Custom instructions from the user to help locate elements:
${customInstructions}

Raw Page Content:
${strippedContent}
`;

    try {
        let textResult = await callLLM(null, systemPrompt, undefined, { locationId, operation: "crm_extraction", jsonMode: true });
        
        // Strip markdown blocks if the AI returned them
        if (textResult.includes('```json')) {
            textResult = textResult.replace(/```json/g, '').replace(/```/g, '');
        }

        const parsedJson: RawListing[] = JSON.parse(textResult).listings;
        if (!Array.isArray(parsedJson)) throw new Error("Missing listing array.");
        
        // Embellish the array with the known base source URL 
        return parsedJson.map(listing => ({
            ...listing,
            url: url // we only have the index URL context here unless AI found hrefs
        }));

    } catch (e: any) {
        console.error(`[GenericAIExtractor] AI Extraction failed:`, e.message);
        return [];
    }
}
