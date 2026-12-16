// src/hooks/useProtocolManager.js
import { saveProtocol } from "../api/protocols";
import { cleanCustomField, normalizeIdentifiers, DEFAULT_RECORDINGS_FILE_NAME } from "../components/Identifiers/IdentifierFields";
import { useMappings } from "../context/MappingContext";

export function useProtocolManager() {
  const { mappings } = useMappings();

  // library: a library entry has no study (project_id null); the server accepts that only on an existing entry.
  async function saveNewProtocol(tasks, selectedProtocol, projectId, editingMode, { library = false } = {}) {
    if (!projectId && !library) throw new Error("Missing projectId when saving protocol");
    const langCodes = Array.isArray(selectedProtocol.language) 
      ? selectedProtocol.language 
      : [selectedProtocol.language || "en"];
      
    // 2. Map the string codes ('en', 'cs') to their integer database IDs (1, 2)
    const languageIds = langCodes.map(code => {
      const match = mappings.languages.find(l => l.code === code);
      return match ? match.id : 1; // Fallback to 1 (English) if not found
    });
    const version = editingMode? selectedProtocol.versionNext : 1;

    const protocolData = {
      protocol_group_id: editingMode? selectedProtocol.protocol_group_id : undefined,
      name: selectedProtocol.name,
      language_id: languageIds,
      description: selectedProtocol.description,
      version: version,
      tasks: tasks.map((task, index) => ({
        task_id: mappings.tasks.find(t => t.category === task.category)?.id,
        task_order: index + 1,
        params: task,
      })),
      project_id: library ? null : Number(projectId),
      editingMode,
      info_text: selectedProtocol.info_text,
      instructions_text: selectedProtocol.instructions_text,
      required_identifiers: normalizeIdentifiers(selectedProtocol.required_identifiers).map((f) => cleanCustomField(f)),
      recordings_file_name: (selectedProtocol.recordings_file_name || "").trim() || DEFAULT_RECORDINGS_FILE_NAME,
      instructions_pdf_url: (selectedProtocol.instructions_pdf_url || "").trim() || null,
    };
    console.log("Saving protocol:", protocolData);
    const result = await saveProtocol(protocolData);
    return result;
  }

  return { saveNewProtocol };
}
