import { getProject } from "../../entities/project/projects";
import { useProjects } from "../../entities/project/ProjectsContext";
import { laneLeftPx } from "./layout";

type ProjectLanesProps = {
  projectOrder: readonly string[];
};

/**
 * プロジェクトごとの縦線（ブランチ）と上部レジェンド。
 */
export function ProjectLanes({ projectOrder }: ProjectLanesProps) {
  const { projectsById } = useProjects();
  return (
    <>
      {projectOrder.map((pk, pi) => (
        <div
          key={pk}
          className="pointer-events-none absolute top-0 bottom-0 z-1 w-0.5 opacity-30"
          style={{
            left: laneLeftPx(pi),
            background: getProject(projectsById, pk).color,
          }}
        />
      ))}
      <ul
        role="list"
        aria-label="プロジェクト凡例"
        className="relative z-2 m-0 flex list-none gap-3 px-4 pt-3.5 pb-1.5"
      >
        {projectOrder.map((k) => {
          const p = getProject(projectsById, k);
          return (
            <li key={k} className="flex items-center gap-1">
              <div
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full"
                style={{ background: p.color }}
              />
              <span className="font-jp text-fg-weak text-[9px]">{p.name}</span>
            </li>
          );
        })}
      </ul>
    </>
  );
}
