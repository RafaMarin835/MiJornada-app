---
name: skill-router
description: Master skill router and orchestrator. Default entry point for evaluating any user prompt or task to determine context, decide which specialized skills in .agents/skills/ (such as grilling, frontend-design, ponytail, or future skills) apply, and orchestrate their execution order. Can be invoked anytime as the default workflow controller.
---

# Skill Router & Orchestrator

Esta skill actúa como el **despachador y orquestador central por defecto** para cualquier proyecto o repositorio. Puede ser consultada y utilizada en **cualquier momento** ante cualquier prompt o requerimiento del usuario.

Su función principal es evaluar la situación planteada, el contexto del proyecto y los archivos en cuestión para decidir dinámicamente si se debe activar alguna de las skills especializadas presentes en el directorio `.agents/skills/`, en qué orden combinarlas, o si la tarea debe ejecutarse de forma directa.

---

## 1. Procedimiento de Inspección y Descubrimiento

En cada invocación:
1. **Identificar las skills disponibles en el entorno**: Consultar el directorio `.agents/skills/` del repositorio actual (usar `list_dir` si se sospecha de skills recién añadidas).
2. **Revisar el catálogo activo**:
   - `grilling`: Stress-testing riguroso de planes, arquitectura, decisiones técnicas o ideas mediante un árbol de decisiones por rondas antes de escribir código.
   - `frontend-design`: Guía de diseño visual distintivo, tipografía, paletas y layouts no genéricos.
   - `ponytail`: Principios de lazy senior developer (código mínimo necesario, reutilización de patrones existentes, YAGNI, diffs limpios y concisos).
   - *Cualquier otra skill presente o añadida*: Leer su `SKILL.md` para entender su propósito (`description`) e integrarla dinámicamente a la decisión.

---

## 2. Matriz de Decisión y Situaciones de Disparo

Evalúa el prompt del usuario y la tarea actual según las siguientes condiciones:

| Situación / Tipo de Tarea | Skills a Activar | Secuencia de Aplicación |
| :--- | :--- | :--- |
| **Stress-test / Debate de planes / Decisiones de arquitectura**<br>- Revisar, auditar o desafiar planes técnicos o RFCs<br>- Discusión de alternativas o decisiones ambiguas<br>- Peticiones de análisis crítico, debate técnico o stress-testing | `grilling` | Leer y aplicar `grilling/SKILL.md`. Interrogar al usuario en rondas estructuradas con preguntas numeradas (frontera de decisiones) y respuestas recomendadas antes de actuar. |
| **Diseño visual / UI / UX**<br>- Crear/modificar pantallas, vistas o componentes web<br>- Decisiones estéticas, paletas de color, tipografías<br>- Landing pages, layouts, rediseño de interfaz | `frontend-design` | Leer y aplicar `frontend-design/SKILL.md` para asegurar una identidad visual intencional, no genérica y coherente con el brief. |
| **Lógica / Código puro / Backend / Refactor**<br>- Endpoints, APIs, servicios, controladores, lógica de dominio<br>- Consultas de bases de datos, procedimientos, migraciones<br>- Corrección de bugs, optimización de algoritmos<br>- Hooks, utilidades lógicas, state management sin foco visual | `ponytail` | Leer y aplicar `ponytail/SKILL.md` para buscar la solución más directa, reutilizar código existente en el repo, evitar dependencias nuevas y lograr el diff más conciso. |
| **Componentes completos o Full-Stack**<br>- Nueva feature interactiva con interfaz y lógica<br>- Formularios con validación e integración de datos/servicios<br>- Rediseño funcional de módulos existentes | `frontend-design` **+** `ponytail` | **Pipeline en dos fases:**<br>1. **Fase Visual (`frontend-design`)**: Definir la dirección estética, tokens, jerarquía y UX.<br>2. **Fase de Implementación (`ponytail`)**: Implementar con el menor código posible, reutilizando librerías y componentes ya existentes en el proyecto. |
| **Flujo completo desde la idea hasta el código**<br>- Propuesta abierta de feature con diseño y desarrollo | `grilling` **→** `frontend-design` **→** `ponytail` | 1. `grilling` clarifica y cierra la arquitectura/decisiones.<br>2. `frontend-design` define la estética y layout.<br>3. `ponytail` ejecuta la implementación mínima y precisa. |
| **Tarea directa / Informativa / Sin skill requerida**<br>- Consultas explicativas, preguntas sobre el repositorio<br>- Tareas operativas simples que no requieren directrices especializadas | *Ninguna* (Ejecución directa) | Proceder de forma inmediata con claridad y precisión sin forzar la activación de skills. |
| **Nuevas skills en `.agents/skills/`** | Skill correspondiente | Si la tarea encaja con el dominio específico de cualquier otra skill del proyecto, activarla siguiendo su propósito declarado. |

---

## 3. Reglas de Coexistencia y Resolución de Conflictos

- **`grilling` vs. Ejecución inmediata**: Si se activa `grilling`, **no se escribe código ni se modifican archivos de producción** hasta que la frontera de decisiones quede acordada con el usuario.
- **`frontend-design` vs. `ponytail` (Estética vs. Dependencias)**: La interfaz debe ser premium y distintiva (`frontend-design`), pero construida **con las herramientas y dependencias ya instaladas en el proyecto** (framework de estilos existente, componentes base del repo, utilidades nativas), sin instalar paquetes superfluos (`ponytail`).
- **Complejidad de código**: El diseño debe lucir profesional, pero el código subyacente debe ser minimalista, sin capas de abstracción innecesarias ni wrappers redundantes.

---

## 4. Instrucción de Ejecución para el Agente

Al procesar la solicitud:

1. **Si requiere una o más skills**:
   - Ejecutar la herramienta `view_file` con `IsSkillFile: true` sobre el archivo `SKILL.md` de cada skill seleccionada dentro de `.agents/skills/<nombre-skill>/SKILL.md`.
   - Notificar al usuario qué skill(s) se activan:
     > *"Activando skill `[nombre-skill]` debido a [motivo breve según la tarea]..."*
   - Ejecutar la tarea siguiendo las directrices de las skills activadas.

2. **Si no requiere ninguna skill especializada**:
   - Responder o proceder directamente con la tarea con la máxima eficiencia y rigor.



