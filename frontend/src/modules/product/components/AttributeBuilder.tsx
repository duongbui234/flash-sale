import type { AttributeFormData } from '../types/product.types';

interface AttributeBuilderProps {
    attributes: AttributeFormData[];
    onChange: (attrs: AttributeFormData[]) => void;
}

export function AttributeBuilder({ attributes, onChange }: AttributeBuilderProps) {
    const addGroup = () => {
        onChange([...attributes, { name: '', values: [] }]);
    };

    const updateName = (index: number, newName: string) => {
        const updated = [...attributes];
        updated[index] = { ...updated[index], name: newName };
        onChange(updated);
    };

    const addValue = (attrIndex: number, value: string) => {
        if (!value.trim()) return;
        const updated = [...attributes];
        if (!updated[attrIndex].values.includes(value.trim())) {
            updated[attrIndex] = {
                ...updated[attrIndex],
                values: [...updated[attrIndex].values, value.trim()],
            };
            onChange(updated);
        }
    };

    const removeValue = (attrIndex: number, valueIndex: number) => {
        const updated = [...attributes];
        updated[attrIndex] = {
            ...updated[attrIndex],
            values: updated[attrIndex].values.filter((_, i) => i !== valueIndex),
        };
        onChange(updated);
    };

    const removeGroup = (index: number) => {
        onChange(attributes.filter((_, i) => i !== index));
    };

    return (
        <section className="space-y-4">
            <div className="flex justify-between items-center border-b pb-2">
                <h2 className="text-lg font-semibold">Phân loại hàng</h2>
                <button
                    type="button"
                    onClick={addGroup}
                    disabled={attributes.length >= 2}
                    className="text-sm text-red-600 hover:text-red-700 font-medium disabled:opacity-50"
                >
                    + Thêm nhóm phân loại
                </button>
            </div>

            {attributes.map((attr, attrIdx) => (
                <div key={attrIdx} className="p-4 border border-dashed border-gray-300 rounded-md bg-gray-50 relative">
                    <button
                        type="button"
                        onClick={() => removeGroup(attrIdx)}
                        className="absolute top-2 right-2 text-gray-400 hover:text-red-500"
                    >
                        ✕
                    </button>

                    <div className="mb-4">
                        <label className="block text-sm font-medium text-gray-700 mb-1">
                            Tên nhóm phân loại {attrIdx + 1}
                        </label>
                        <input
                            type="text"
                            value={attr.name}
                            onChange={(e) => updateName(attrIdx, e.target.value)}
                            className="w-1/2 border border-gray-300 rounded-md px-3 py-1.5 focus:border-red-500 focus:outline-none"
                            placeholder="Ví dụ: Màu sắc, Kích cỡ..."
                        />
                    </div>

                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-2">Các tùy chọn</label>
                        <div className="flex flex-wrap gap-2 mb-2">
                            {attr.values.map((val, valIdx) => (
                                <div
                                    key={valIdx}
                                    className="flex items-center bg-white border border-gray-300 rounded-sm overflow-hidden"
                                >
                                    <span className="px-3 py-1.5 text-sm">{val}</span>
                                    <button
                                        type="button"
                                        onClick={() => removeValue(attrIdx, valIdx)}
                                        className="px-2 py-1.5 hover:bg-red-50 text-gray-500 hover:text-red-500 border-l"
                                    >
                                        ✕
                                    </button>
                                </div>
                            ))}
                        </div>
                        <input
                            type="text"
                            placeholder="Nhập và ấn Enter để thêm..."
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                    e.preventDefault();
                                    addValue(attrIdx, e.currentTarget.value);
                                    e.currentTarget.value = '';
                                }
                            }}
                            className="w-1/2 border border-gray-300 rounded-md px-3 py-1.5 focus:border-red-500 focus:outline-none text-sm"
                        />
                    </div>
                </div>
            ))}
        </section>
    );
}
