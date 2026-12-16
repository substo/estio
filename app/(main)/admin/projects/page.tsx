import { getRequestAuthRealm } from "@/lib/auth/request-realm";
import { crmVocabulary } from "@/lib/branding/crm-vocabulary";
import db from "@/lib/db";
import { getLocationContext } from "@/lib/auth/location-context";
import { ProjectDialog } from "./_components/project-dialog";
import { listProjects } from "@/lib/projects/repository";
import { ProjectFilters } from "./_components/project-filters";
import { Pencil } from "lucide-react";
import { FormButton } from "@/components/form/button";
import { EmptyState, FormPage } from "@/components/form/content";
import { StudioTime } from "@/app/(main)/studio/_components/studio-time";

export default async function ProjectsPage(props: {
    searchParams: Promise<{
        locationId?: string;
        q?: string;
        developer?: string;
        hasProperties?: string;
    }>
}) {
    const realm = await getRequestAuthRealm();
    const vocabulary = crmVocabulary(realm);
    const searchParams = await props.searchParams;
    const location = await getLocationContext();
    if (!location) {
        return <FormPage width="narrow"><EmptyState title="This page could not be opened">The Location was not found. Reload the page, or choose a Location again.</EmptyState></FormPage>;
    }
    const locationId = location.id;
    const timeZone = (await db.location.findUnique({ where: { id: locationId }, select: { timeZone: true } }))?.timeZone ?? null;

    // Parse search params
    const q = searchParams.q || undefined;
    const developer = searchParams.developer || undefined;
    const hasProperties = realm === 'estio' && searchParams.hasProperties === 'true';

    const projects = await listProjects({
        locationId,
        q,
        developer,
        hasProperties
    });

    // Fetch unique developers for the filter dropdown
    // 1. Developers from existing Projects
    const usedDevelopers = await db.project.findMany({
        where: { locationId, developer: { not: null } },
        select: { developer: true },
        distinct: ['developer']
    }).then(res => res.map(p => p.developer!).filter(Boolean));

    // 2. Developers from Company table
    const companyDevelopers = await db.company.findMany({
        where: { locationId, ...(realm === 'estio' ? { type: { contains: 'Developer', mode: 'insensitive' as const } } : {}) },
        select: { name: true }
    }).then(res => res.map(c => c.name));

    // 3. Merge and unique
    const developers = Array.from(new Set([...usedDevelopers, ...companyDevelopers])).sort();

    const hasCriteria = Boolean(q || developer || hasProperties);
    const estio = realm === "estio";
    const website = (url: string) => (url.startsWith("http") ? url : `https://${url}`);
    const edit = (project: (typeof projects)[number]) => (
        <ProjectDialog
            locationId={locationId}
            project={project}
            triggerButton={<FormButton variant="ghost" size="sm" icon={<Pencil aria-hidden="true" />}>Edit<span className="fm-sr"> {project.name}</span></FormButton>}
        />
    );

    return (
        <FormPage width="page">
            <header className="fm-page-head">
                <div style={{ display: "grid", gap: "0.25rem" }}>
                    <h1 className="fm-title fm-title--compact">Projects</h1>
                    <p className="fm-meta">{projects.length === 0 ? vocabulary.projectSummary : `${projects.length} ${projects.length === 1 ? "project" : "projects"}${hasCriteria ? " match" : ""}. ${vocabulary.projectSummary}`}</p>
                </div>
                <ProjectDialog locationId={locationId} />
            </header>

            <ProjectFilters developers={developers} />

            {projects.length === 0 ? (
                <EmptyState title={hasCriteria ? "No projects match these filters" : "No projects yet"}>
                    {hasCriteria ? "Change or clear the filters to see more projects." : "Use Add project to create the first one."}
                </EmptyState>
            ) : <>
                <div className="fm-table-wrap fm-table-wrap--cards">
                    <table className="fm-table">
                        <caption className="fm-sr">Projects, with {vocabulary.projectCompanyLower}, place, completion and actions.</caption>
                        <thead>
                            <tr>
                                <th scope="col">Name</th>
                                <th scope="col">{vocabulary.projectCompany}</th>
                                <th scope="col">{estio ? "Location" : vocabulary.projectArea}</th>
                                <th scope="col">{estio ? "Completion" : vocabulary.projectTarget}</th>
                                {estio ? <th scope="col">Units</th> : null}
                                {estio ? <th scope="col">Properties</th> : null}
                                <th scope="col"><span className="fm-sr">Actions</span></th>
                            </tr>
                        </thead>
                        <tbody>
                            {projects.map((project) => (
                                <tr key={project.id}>
                                    <td>
                                        <div className="flex flex-col">
                                            <strong>{project.name}</strong>
                                            {project.website && (
                                                <a href={website(project.website)} target="_blank" rel="noopener noreferrer" className="fm-link fm-meta">
                                                    Visit website<span className="fm-sr"> for {project.name} (opens in a new tab)</span>
                                                </a>
                                            )}
                                        </div>
                                    </td>
                                    <td>{project.developer || <span className="fm-meta">Not set</span>}</td>
                                    <td>{project.projectLocation || <span className="fm-meta">Not set</span>}</td>
                                    <td>{project.completionDate ? <StudioTime value={project.completionDate} timeZone="UTC" style="date" /> : <span className="fm-meta">Not set</span>}</td>
                                    {estio ? <td>{project.totalUnits?.toString() || <span className="fm-meta">Not set</span>}</td> : null}
                                    {estio ? <td><span className="fm-tag">{project._count.properties} linked</span></td> : null}
                                    <td>{edit(project)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                <ul className="fm-phone-cards" aria-label="Projects" style={{ listStyle: "none", padding: 0, margin: 0 }}>
                    {projects.map((project) => (
                        <li key={project.id} className="fm-panel">
                            <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", alignItems: "flex-start" }}>
                                <strong style={{ overflowWrap: "anywhere" }}>{project.name}</strong>
                                {estio ? <span className="fm-tag">{project._count.properties} linked</span> : null}
                            </div>
                            <dl className="fm-kv-grid">
                                <div className="fm-kv"><dt>{vocabulary.projectCompany}</dt><dd>{project.developer || "Not set"}</dd></div>
                                <div className="fm-kv"><dt>{estio ? "Location" : vocabulary.projectArea}</dt><dd>{project.projectLocation || "Not set"}</dd></div>
                                <div className="fm-kv"><dt>{estio ? "Completion" : vocabulary.projectTarget}</dt><dd>{project.completionDate ? <StudioTime value={project.completionDate} timeZone="UTC" style="date" /> : "Not set"}</dd></div>
                                {estio ? <div className="fm-kv"><dt>Units</dt><dd>{project.totalUnits?.toString() || "Not set"}</dd></div> : null}
                            </dl>
                            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
                                {edit(project)}
                                {project.website ? <a href={website(project.website)} target="_blank" rel="noopener noreferrer" className="fm-link fm-meta">Visit website<span className="fm-sr"> for {project.name} (opens in a new tab)</span></a> : null}
                            </div>
                        </li>
                    ))}
                </ul>
            </>}
        </FormPage>
    );
}
